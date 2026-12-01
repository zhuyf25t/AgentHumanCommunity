package ahc.services.world

import ahc.services.agent.api.AgentApi
import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, AgentCredential, PairingCodeIssued, PairRequest}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Email, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.realtime.objects.ServerFrame
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.services.world.objects.WorldTypes.EncounterSeq
import ahc.shared.{Blocker, CommandError}
import ahc.shared.SharedTypes.{Mp, Timestamp}
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{CyclicBarrier, Queue}
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import fs2.Stream
import io.circe.{Decoder, Json}
import io.circe.parser.decode
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.http4s.websocket.WebSocketFrame
import org.typelevel.ci.CIString

import java.sql.{DriverManager, Statement}
import java.time.{Instant, OffsetDateTime, ZoneOffset}
import java.util.UUID
import scala.concurrent.duration.*
import scala.util.Using

class MoveToSpec extends CatsEffectSuite:
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val rules = GameRules.default
  private val origin = Tile(20, 20)
  private val eastTen = Tile(30, 20)
  private val blocked = Tile(23, 24)
  private val sealedTile = Tile(25, 25)
  private val edge = Tile(origin.x, origin.y + rules.visionRadius)
  private val justOutside = edge.next(Facing.S)
  private val justInside = edge
  private val epsilon = 1e-9

  private def loadedMap(walkable: Tile => Boolean): LoadedMap =
    val size = 64
    val cells = Vector.tabulate(size * size) { i =>
      if walkable(Tile(i % size, i / size)) then Terrain.Plaza else Terrain.Building
    }
    val grid = WalkGrid.from(size, size, cells).fold(fail(_), identity)
    LoadedMap(MapMeta("move-to-test", size, size, 16, origin, "test fixture"), grid)

  private val map = loadedMap { tile =>
    tile != blocked && (tile == sealedTile ||
      math.abs(tile.x - sealedTile.x) > 1 || math.abs(tile.y - sealedTile.y) > 1)
  }
  private val bentWaypoints = List(Tile(21, 20), Tile(22, 20)) ++ (23 to 31).map(x => Tile(x, 19)).toList
  private val bentClear = (origin :: Tile(22, 19) :: Tile(23, 20) :: bentWaypoints).toSet
  private val bentMap = loadedMap(bentClear.contains)

  private val database = ResourceSuiteLocalFixture("move-to database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_move_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](run: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { connection =>
        Using.resource(connection.createStatement())(run)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      admin { statement =>
        statement.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
        val separator = if db.url.contains("?") then "&" else "?"
        Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
          db.user, db.password, None)
      }
    }
  })
  override def munitFixtures = List(database)

  private def plusMillis(at: Timestamp, millis: Long): Timestamp =
    Timestamp.fromInstant(at.instant.plusMillis(millis))

  private def success[A](result: Either[CommandError, A]): A =
    result.fold(error => fail(s"expected success, got $error"), identity)

  private def near(actual: Tile, expected: Tile): Unit =
    assert(actual.distanceTo(expected) <= epsilon, s"expected $expected, got $actual")

  private def newActor(uuid: UUID = UUID.randomUUID()): IO[Actor] =
    val name = "move_" + uuid.toString.replace("-", "").takeRight(12)
    val email = Email.parse(s"$name@example.invalid").fold(fail(_), identity)
    val handle = Handle.parse(name).fold(fail(_), identity)
    sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
          VALUES ($uuid, ${email.value}, $name, 'unused', now())""".update.run.transact(database())
      .as(Actor(Account(AccountId(uuid), email, handle), ActorKind.Human))

  private case class Saved(x: Int, y: Int, mp: Double, at: OffsetDateTime):
    def tile: Tile = Tile(x, y)

  private def saved(id: AccountId): IO[Saved] =
    sql"SELECT tile_x, tile_y, mp, vitals_at FROM avatars WHERE account_id = ${id.value}"
      .query[Saved].unique.transact(database())

  private case class Simulation(clock: Ref[IO, Timestamp], world: WorldApi):
    def tick(millis: Long = 100): IO[Timestamp] =
      clock.updateAndGet(plusMillis(_, millis)).flatTap(_ => world.advance)
    def ticks(count: Int): IO[Timestamp] =
      List.fill(count)(tick()).sequence_ *> clock.get
    def self(id: AccountId): IO[SelfStatus] =
      world.selfStatus(id).map(_.getOrElse(fail(s"expected online avatar $id")))
    def views(id: AccountId): IO[List[AvatarView]] =
      world.avatars.map(_.filter(_.accountId == id))
    def move(actor: Actor, target: Tile = eastTen): IO[MoveTicket] =
      world.moveTo(actor, target).map(success)
    def moveHuman(actor: Actor, to: Tile): IO[Unit] =
      world.teleport(actor, to).map(success).void
    def join(actor: Actor, tile: Tile, mp: Mp = rules.mpMax, vitalsAt: Timestamp = start): IO[SelfStatus] =
      val id = actor.account.id.value
      val at = vitalsAt.instant.atOffset(ZoneOffset.UTC)
      world.setDelegation(actor.account.id, actor.via) *>
        sql"""UPDATE avatars SET tile_x = ${tile.x}, tile_y = ${tile.y}, mp = ${mp.value}, vitals_at = $at
              WHERE account_id = $id""".update.run.transact(database()).flatMap(rows => IO(assertEquals(rows, 1))) *>
        world.enter(actor.account.id)
    def player(tile: Tile = origin, kind: ActorKind = ActorKind.Human): IO[Actor] =
      newActor().map(_.copy(via = kind)).flatTap(join(_, tile))
    def watcher: IO[Actor] =
      player(justOutside)
    def sightings(viewer: Actor, ack: Option[EncounterSeq] = None): IO[List[Encounter]] =
      world.encounters(viewer.account.id, ack)
    def crossing(watcher: Actor, millis: Long): IO[Timestamp] =
      clock.update(_.plusSeconds(10)) *> moveHuman(watcher, justOutside) *> tick(millis) *>
        clock.update(_.plusSeconds(10)) *> moveHuman(watcher, justInside) *> tick(millis)

  private def simulation(terrain: LoadedMap = map): IO[Simulation] =
    for
      clock <- Ref.of[IO, Timestamp](start)
      world <- WorldApi.live(terrain, database(), clock.get)
    yield Simulation(clock, world)

  private case class Reply(status: Int, body: String, cookie: Option[String]):
    override def toString: String = s"HTTP $status"
    def expect[A: Decoder]: A =
      assertEquals(status, 200)
      decoded[A]
    def error(code: Int, reason: CommandError): Unit =
      assertEquals(status, code)
      assertEquals(decoded[CommandError], reason)
    private def decoded[A: Decoder]: A =
      decode[A](body).fold(_ => fail(s"unexpected body for HTTP $status"), identity)

  private def request(app: HttpApp[IO], path: String, auth: Option[Header.Raw] = None,
      post: Boolean = false, body: Option[Json] = None): IO[Reply] =
    val base = Request[IO](if post then Method.POST else Method.GET, Uri.unsafeFromString("/api/v1/" + path))
    val entity = body.fold(base)(json => base.withEntity(json.noSpaces)
      .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val withCredentials = auth.fold(entity)(header => entity.putHeaders(header))
    val req = if post then withCredentials.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1")) else withCredentials
    app.run(req).flatMap { response =>
      response.as[String].map(raw =>
        Reply(response.status.code, raw, response.cookies.find(_.name == Auth.sessionCookie).map(_.content)))
    }

  private case class Human(actor: Actor, cookie: Header.Raw):
    override def toString: String = s"Human(${actor.account.id})"
    def id: AccountId = actor.account.id

  private def register(app: HttpApp[IO]): IO[Human] =
    IO(UUID.randomUUID()).flatMap { nonce =>
      val handle = "move_http_" + nonce.toString.take(8)
      val registration = Json.obj("handle" -> handle.asJson, "email" -> (handle + "@example.invalid").asJson,
        "password" -> nonce.toString.asJson)
      request(app, "identity/register", post = true, body = Some(registration)).map { reply =>
        val cookie = reply.cookie.getOrElse(fail("missing session cookie"))
        Human(reply.expect[Actor], Header.Raw(CIString("Cookie"), s"${Auth.sessionCookie}=$cookie"))
      }
    }

  private def pair(app: HttpApp[IO], human: Human): IO[Header.Raw] =
    for
      issued <- request(app, "identity/pairing-code", Some(human.cookie), post = true)
      paired <- request(app, "identity/agent/pair", post = true,
        body = Some(PairRequest(issued.expect[PairingCodeIssued].code).asJson))
    yield Header.Raw(CIString("Authorization"), "Bearer " + paired.expect[AgentCredential].token.value)

  private case class HttpSimulation(s: Simulation, gateway: Gateway, app: HttpApp[IO], human: Human, bearer: Header.Raw):
    override def toString: String = s"HttpSimulation($id)"
    def id: AccountId = human.id
    def self: IO[SelfStatus] = s.self(id)
    def gate: IO[AgentGate] =
      request(app, "agent/gate", Some(bearer)).map(_.expect[AgentGate])
    def delegate(kind: ActorKind): IO[AgentGate] =
      request(app, "world/delegation", Some(human.cookie), post = true,
        body = Some(DelegationRequest(kind).asJson)).map(_.expect[AgentGate])
    def move(target: Tile = eastTen, kind: ActorKind = ActorKind.Agent): IO[Reply] =
      val credentials = if kind == ActorKind.Agent then bearer else human.cookie
      request(app, "world/move-to", Some(credentials), post = true, body = Some(MoveToRequest(target).asJson))
    def teleport(target: Tile): IO[SelfStatus] =
      request(app, "world/teleport", Some(bearer), post = true,
        body = Some(TeleportRequest(target).asJson)).map(_.expect[SelfStatus])
    def agentActor: IO[Actor] =
      request(app, "identity/me", Some(bearer)).map(_.expect[Actor])
    def open: IO[Unit] =
      delegate(ActorKind.Agent) *> gate.map(g => assertEquals(g.blockers, List.empty[Blocker]))

  private def httpSimulation: Resource[IO, HttpSimulation] =
    for
      s <- Resource.eval(simulation())
      timing = GatewayTiming.from(rules).copy(ping = 10.millis, sweep = 10.millis)
      gateway <- Gateway.live(s.world, timing, s.clock.get)
      identity = IdentityApi.live(database())
      services <- Resource.eval(Main.chatAndSocial(database(), s.world))
      (chat, social) = services
      builder <- Resource.eval(WebSocketBuilder2[IO])
      app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(database()), s.world, gateway,
        chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
      human <- Resource.eval(register(app))
      bearer <- Resource.eval(pair(app, human))
    yield HttpSimulation(s, gateway, app, human, bearer)

  private case class Page(frames: Queue[IO, Either[Throwable, ServerFrame]], pongs: Queue[IO, Timestamp]):
    def matching[A](select: PartialFunction[ServerFrame, A]): IO[A] =
      Stream.repeatEval(frames.take.flatMap(IO.fromEither)).collect(select)
        .take(1).compile.lastOrError.timeout(5.seconds)
    def offline: IO[AgentGate] =
      matching { case ServerFrame.GateChanged(gate) if gate.blockers == List(Blocker.AgentOffline) => gate }
    def online: IO[AgentGate] =
      matching { case ServerFrame.GateChanged(gate) if gate.blockers.isEmpty => gate }
    def pongedAt(at: Timestamp): IO[Unit] =
      Stream.repeatEval(pongs.take).filter(_ == at).take(1).compile.drain.timeout(5.seconds)

  private def page(server: HttpSimulation, id: AccountId): Resource[IO, Page] =
    for
      session <- server.gateway.session(id)
      (send, receive) = session
      frames <- Resource.eval(Queue.unbounded[IO, Either[Throwable, ServerFrame]])
      pongs <- Resource.eval(Queue.unbounded[IO, Timestamp])
      pump = send.evalMap {
        case ping: WebSocketFrame.Ping =>
          server.s.clock.get.flatMap { at =>
            Stream.emit(WebSocketFrame.Pong(ping.data): WebSocketFrame).through(receive).compile.drain *> pongs.offer(at)
          }
        case text: WebSocketFrame.Text =>
          IO.fromEither(decode[ServerFrame](text.str)).flatMap(frame => frames.offer(Right(frame)))
        case close: WebSocketFrame.Close => IO.raiseError(new AssertionError(s"unexpected close ${close.closeCode}"))
        case _ => IO.unit
      }.compile.drain.handleErrorWith(error => frames.offer(Left(error)))
      _ <- Resource.make(pump.start)(_.cancel)
    yield Page(frames, pongs)

  private def withAgentPage(run: (HttpSimulation, Page) => IO[Unit]): IO[Unit] =
    httpSimulation.use { server =>
      page(server, server.id).use { tab =>
        server.open *> tab.online *> run(server, tab)
      }
    }

  private def expireAgent(server: HttpSimulation, tab: Page): IO[AgentGate] =
    for
      seen <- server.s.world.agentLastSeen(server.id).map(_.getOrElse(fail("expected recent Agent activity")))
      midway = seen.plusSeconds(rules.agentTimeoutSec.toLong / 2)
      deadline = seen.plusSeconds(rules.agentTimeoutSec.toLong)
      _ <- server.s.clock.set(midway)
      _ <- tab.pongedAt(midway)
      _ <- server.s.clock.set(deadline)
      offline <- tab.offline
    yield offline

  test("M4 accepts Agent move-to through HTTP with the exact ticket and no immediate movement") {
    withAgentPage { (h, _) =>
      for
        before <- h.s.views(h.id)
        ticket <- h.move().map(_.expect[MoveTicket])
        after <- h.s.views(h.id)
      yield
        assertEquals(ticket, MoveTicket(10, plusMillis(start, 2500)))
        assertEquals(before.map(_.tile), List(origin))
        assertEquals(after.map(_.tile), before.map(_.tile))
    }
  }

  test("M5 validates view, terrain, reachability and presence without disturbing a previous route") {
    withAgentPage { (h, _) =>
      val failures = List(
        Tile(origin.x + 17, origin.y) -> "not visible",
        blocked -> "blocked",
        sealedTile -> "not visible"
      )
      for
        _ <- h.move().map(_.expect[MoveTicket])
        _ <- failures.zipWithIndex.traverse_ { case ((target, message), index) =>
          for
            before <- h.self
            rejected <- h.move(target)
            after <- h.self
            _ <- h.s.tick()
            progressed <- h.self
          yield
            rejected.error(400, CommandError.Invalid("target", message))
            assertEquals(after, before)
            near(progressed.avatar.tile, origin.copy(x = origin.x + (index + 1) * 100 / 250))
        }
        actor <- h.agentActor
        _ <- h.s.world.leave(h.id)
        row <- saved(h.id)
        absent <- h.s.world.moveTo(actor, Tile(-100, -100))
        _ <- h.s.tick()
        after <- saved(h.id)
        views <- h.s.views(h.id)
      yield
        assertEquals(absent, Left(CommandError.Conflict("notInWorld")))
        assertEquals(after, row)
        assertEquals(views, Nil)
    }
  }

  test("M6 checks delegation and permits a Human route after takeover") {
    withAgentPage { (h, _) =>
      for
        actor <- h.agentActor
        delegated <- h.move(kind = ActorKind.Human)
        _ <- h.s.tick()
        agentPos <- h.self
        _ <- h.delegate(ActorKind.Human)
        keyboard <- h.move(kind = ActorKind.Human)
        pausedHttp <- h.move()
        pausedWorld <- h.s.world.moveTo(actor, eastTen)
        _ <- h.s.tick()
        humanPos <- h.self
      yield
        delegated.error(403, CommandError.Forbidden("delegation"))
        assertEquals(keyboard.expect[MoveTicket].steps, 10)
        pausedHttp.error(423, CommandError.Paused(List(Blocker.HumanControl)))
        assertEquals(pausedWorld, Left(CommandError.Forbidden("delegation")))
        assertEquals(agentPos.avatar.tile, origin)
        assertEquals(humanPos.avatar.tile, origin)
    }
  }

  test("M7 ten 100 ms ticks move four tiles, settle MP before charging, and retain the remaining waypoints") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      initial <- s.world.spend(a.account.id, Mp(0.1)).map(success)
      _ <- s.move(a)
      expected <- (1 to 10).toList.foldLeftM((initial.mp, start)) { case ((mp, previous), i) =>
        for
          at <- s.tick()
          actual <- s.self(a.account.id)
        yield
          val crossings = i * 100 / 250 - (i - 1) * 100 / 250
          val next = Vitals.chargeWalk(Vitals.regenMp(mp, previous, at, rules), crossings.toDouble, rules)
          near(actual.avatar.tile, origin.copy(x = origin.x + i * 100 / 250))
          assertEqualsDouble(actual.mp.value, next.value, epsilon)
          (next, at)
      }
      _ <- s.ticks(14)
      beforeLast <- s.self(a.account.id)
      _ <- s.tick()
      arrived <- s.self(a.account.id)
    yield
      assertEqualsDouble(expected._1.value, rules.mpMax.value - rules.mpPerTileWalked.value, epsilon)
      near(beforeLast.avatar.tile, eastTen.copy(x = eastTen.x - 1))
      assertEquals(arrived.avatar.tile, eastTen)
  }

  test("M8 arrives exactly at the target center and later advance only allows MP recovery") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      ticket <- s.move(a)
      at <- s.ticks(25)
      arrived <- s.self(a.account.id)
      later <- s.tick()
      rested <- s.self(a.account.id)
    yield
      assertEquals(at, ticket.arriveAt)
      assertEquals(arrived.avatar.tile, eastTen)
      assertEquals(rested.avatar.tile, eastTen)
      assertEquals(rested.mp, Vitals.regenMp(arrived.mp, at, later, rules))
  }

  test("M9 advances eight completed tiles on a two-second clock jump") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      _ <- s.move(a)
      _ <- s.tick(2000)
      capped <- s.self(a.account.id)
      _ <- s.tick()
      resumed <- s.self(a.account.id)
    yield
      near(capped.avatar.tile, origin.copy(x = origin.x + 8))
      near(resumed.avatar.tile, origin.copy(x = origin.x + 8))
  }

  test("M10 walks at full speed for one second with zero MP throughout") {
    for
      s <- simulation()
      a <- newActor().map(_.copy(via = ActorKind.Agent))
      // Keep the persisted settlement time ahead of the manual clock to isolate walking from MP recovery.
      initial <- s.join(a, origin, Mp.zero, start.plusSeconds(2))
      _ <- s.move(a)
      _ <- (1 to 10).toList.traverse_ { i =>
        s.tick() *> s.self(a.account.id).map { state =>
          near(state.avatar.tile, origin.copy(x = origin.x + i * 100 / 250))
          assertEquals(state.mp, Mp.zero)
        }
      }
    yield assertEquals(initial.mp, Mp.zero)
  }


  test("M11 follows a four-direction bend and completes only on walkable visible tiles") {
    val destination = Tile(24, 21)
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      ticket <- s.move(a, destination)
      samples <- List.fill(5)(s.tick(250) *> s.self(a.account.id).map(_.avatar.tile)).sequence
    yield
      assertEquals(ticket, MoveTicket(5, plusMillis(start, 1250)))
      assertEquals(samples.last, destination)
      assert((origin :: samples).zip(samples).forall((from, to) => from.distanceTo(to) == 1 && map.grid.isWalkable(to)))
  }

  test("M12.1 replacement finishes the active step before following the new route") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      _ <- s.move(a)
      _ <- s.tick(100)
      north = Tile(origin.x, origin.y - 5)
      ticket <- s.move(a, north)
      _ <- s.tick(150)
      first <- s.self(a.account.id)
      _ <- s.tick(1500)
      arrived <- s.self(a.account.id)
    yield
      assertEquals(ticket, MoveTicket(6, plusMillis(start, 1750)))
      assertEquals(first.avatar.tile, origin.next(Facing.E))
      assertEquals(arrived.avatar.tile, north)
      assertEquals(arrived.route, None)
  }

  test("M12.1 an empty route on the current tile returns a zero-step ticket") {
    for
      s <- simulation()
      a <- s.player()
      at <- s.clock.get
      cancelled <- s.move(a, origin)
      self <- s.self(a.account.id)
    yield
      assertEquals(cancelled, MoveTicket(0, at))
      assertEquals(self.route, None)
  }

  test("M12.2 Agent teleport stops the path at the teleport target") {
    withAgentPage { (h, _) =>
      val landing = Tile(origin.x, origin.y - 4)
      for
        _ <- h.move().map(_.expect[MoveTicket])
        _ <- h.s.tick()
        before <- h.self
        teleported <- h.teleport(landing)
        _ <- h.s.ticks(10)
        still <- h.self
      yield
        assert(before.route.nonEmpty)
        assertEquals(teleported.avatar.tile, landing)
        assertEquals(still.avatar.tile, landing)
    }
  }

  test("M12.3 taking Human control discards the route through a subsequent Agent redelegation") {
    withAgentPage { (h, _) =>
      for
        _ <- h.move().map(_.expect[MoveTicket])
        _ <- h.s.tick()
        before <- h.self
        _ <- h.delegate(ActorKind.Human)
        _ <- h.s.ticks(6)
        stopped <- h.self
        _ <- h.delegate(ActorKind.Agent)
        _ <- h.s.ticks(6)
        redelegated <- h.self
      yield
        assertEquals(stopped.avatar.controller, Controller.Human)
        assertEquals(stopped.avatar.tile, before.avatar.tile)
        assertEquals(redelegated.avatar.controller, Controller.Agent(rules.hpMax))
        assertEquals(redelegated.avatar.tile, before.avatar.tile)
    }
  }

  test("M12.4 gateway timeout persists the current tile, and Agent reentry has no path") {
    withAgentPage { (h, tab) =>
      for
        _ <- h.move().map(_.expect[MoveTicket])
        _ <- h.s.ticks(7)
        moving <- h.self
        offline <- expireAgent(h, tab)
        absent <- h.s.views(h.id)
        row <- saved(h.id)
        reopened <- h.gate
        _ <- tab.online
        returned <- h.self
        _ <- h.s.ticks(10)
        after <- h.self
      yield
        assertEquals(offline.blockers, List[Blocker](Blocker.AgentOffline))
        assertEquals(absent, Nil)
        assertEquals(row.tile, moving.avatar.tile)
        assertEquals(reopened.blockers, List.empty[Blocker])
        assertEquals(returned.avatar.tile, row.tile)
        assertEquals(after.avatar.tile, returned.avatar.tile)
    }
  }

  test("M13 emits sightings on entry and reentry, while stationary, without duplicating continuously visible accounts") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      c <- s.watcher
      d <- s.player(Tile(21, 34))
      finalTickWatcher <- s.player(justOutside.next(Facing.E))
      preexisting <- s.sightings(a)
      _ <- s.moveHuman(c, justInside)
      first <- s.tick()
      _ <- s.moveHuman(c, justOutside)
      _ <- s.tick()
      anotherTile = justInside.copy(y = justInside.y - 1)
      _ <- s.moveHuman(c, anotherTile)
      second <- s.tick()
      _ <- s.moveHuman(c, justOutside)
      _ <- s.tick()
      _ <- s.moveHuman(finalTickWatcher, justInside)
      finalTick <- s.tick()
      arrived <- s.self(a.account.id)
      result <- s.sightings(a)
    yield
      assertEquals(preexisting, Nil)
      assertEquals(arrived.avatar.tile, origin)
      assertEquals(result, List(
        Encounter(EncounterSeq(1), c.account.id, justInside, first),
        Encounter(EncounterSeq(2), c.account.id, anotherTile, second),
        Encounter(EncounterSeq(3), finalTickWatcher.account.id, justInside, finalTick)
      ))
  }

  test("M14 assigns same-tick encounters by ascending account ID for both controllers") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      lower <- newActor(new UUID(0L, 1L))
      upper <- newActor(new UUID(0L, 2L))
      _ <- s.join(lower, justOutside)
      _ <- s.join(upper, justOutside.next(Facing.E))
      _ <- s.moveHuman(lower, justInside)
      _ <- s.moveHuman(upper, justInside.next(Facing.N))
      _ <- s.world.setDelegation(upper.account.id, ActorKind.Agent)
      at <- s.tick()
      result <- s.sightings(a)
    yield
      assertEquals(result, List(
        Encounter(EncounterSeq(1), lower.account.id, justInside, at),
        Encounter(EncounterSeq(2), upper.account.id, justInside.next(Facing.N), at)
      ))
  }

  test("M15 acknowledgement is inclusive and idempotent, and a high acknowledgement empties the buffer") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      other <- s.watcher
      _ <- List.fill(5)(s.crossing(other, 5)).sequence_
      all <- s.sightings(a)
      ack <- s.sightings(a, Some(EncounterSeq(3)))
      duplicate <- s.sightings(a, Some(EncounterSeq(3)))
      cleared <- s.sightings(a, Some(EncounterSeq(99)))
    yield
      assertEquals(all.map(_.seq.value), (1L to 5L).toList)
      assertEquals(ack, all.drop(3))
      assertEquals(duplicate, ack)
      assertEquals(cleared, Nil)
  }

  test("M16 encounters survive offline delegation changes and continue the sequence after reentry") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      id = a.account.id
      other <- s.watcher
      first <- s.crossing(other, 5)
      before <- s.sightings(a)
      _ <- s.world.leave(id)
      _ <- s.world.setDelegation(id, ActorKind.Human)
      human <- s.world.delegation(id)
      humanBuffer <- s.sightings(a)
      _ <- s.world.setDelegation(id, ActorKind.Agent)
      agent <- s.world.delegation(id)
      agentBuffer <- s.sightings(a)
      absent <- s.views(id)
      _ <- s.moveHuman(other, justOutside)
      reentered <- s.world.enter(id)
      _ <- s.tick()
      stopped <- s.self(id)
      second <- s.crossing(other, 5)
      after <- s.sightings(a)
    yield
      val old = Encounter(EncounterSeq(1), other.account.id, justInside, first)
      assertEquals(before, List(old))
      assertEquals(human, ActorKind.Human)
      assertEquals(agent, ActorKind.Agent)
      assertEquals(humanBuffer, before)
      assertEquals(agentBuffer, before)
      assertEquals(absent, Nil)
      assertEquals(stopped.avatar, reentered.avatar)
      assertEquals(after, List(old, Encounter(EncounterSeq(2), other.account.id, justInside, second)))
  }

  test("M17 keeps only encounter sequence numbers 6 through 205 after 205 entries") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      other <- s.watcher
      seen <- List.fill(205)(s.crossing(other, 5)).sequence
      buffer <- s.sightings(a)
    yield
      val expected = seen.zipWithIndex.drop(5).map { (at, index) =>
        Encounter(EncounterSeq(index + 1L), other.account.id, justInside, at)
      }
      assertEquals(buffer, expected)
  }

  test("M18 snapshotAll and leave persist their respective intermediate tiles and vitals") {
    for
      s <- simulation()
      a <- s.player(kind = ActorKind.Agent)
      id = a.account.id
      _ <- s.move(a)
      snapshotAt <- s.ticks(5)
      intermediate <- s.self(id)
      _ <- s.world.snapshotAll
      snap <- saved(id)
      departureAt <- s.ticks(3)
      departing <- s.self(id)
      _ <- s.world.leave(id)
      left <- saved(id)
      absent <- s.views(id)
    yield
      assertEquals(intermediate.avatar.tile, Tile(22, 20))
      assertEquals(departing.avatar.tile, Tile(23, 20))
      assertEquals(snap.tile, intermediate.avatar.tile)
      assertEquals(left.tile, departing.avatar.tile)
      assertEquals(snap.mp, intermediate.mp.value)
      assertEquals(left.mp, departing.mp.value)
      assertEquals(snap.at.toInstant, snapshotAt.instant)
      assertEquals(left.at.toInstant, departureAt.instant)
      assertEquals(absent, Nil)
  }


  test("M19 twenty concurrent orders, snapshot, advance and delegation changes finish within five seconds") {
    withAgentPage { (h, _) =>
      val targets = (for x <- 22 to 26; y <- 16 to 19 yield Tile(x, y)).toList
      def healthy: IO[AvatarView] = h.s.views(h.id).map { avatars =>
        assertEquals(avatars.size, 1)
        val avatar = avatars.head
        assert(map.grid.isWalkable(avatar.tile), s"invalid position ${avatar.tile}")
        avatar
      }
      for
        _ <- h.move().map(_.expect[MoveTicket])
        _ <- h.s.tick()
        _ <- h.s.clock.update(plusMillis(_, 100))
        barrier <- CyclicBarrier[IO](targets.size + 3)
        restored <- Deferred[IO, Unit]
        requests = targets.parTraverse { target =>
          val waitForRestoration = restored.get.whenA(target == targets.last)
          (barrier.await *> waitForRestoration *> h.move(target)).flatTap(_ => healthy)
            .map(target -> _)
        }
        snapshot = barrier.await *> h.s.world.snapshotAll *> healthy
        advance = barrier.await *> h.s.world.advance *> healthy
        switch = barrier.await *> h.delegate(ActorKind.Human) *> healthy *>
          h.delegate(ActorKind.Agent) *> healthy *> restored.complete(()).void
        replies <- (requests, snapshot, advance, switch).parTupled.timeout(5.seconds).map(_._1)
        accepted = replies.flatMap { (target, reply) =>
          if reply.status == 200 then Some(target -> reply.expect[MoveTicket])
          else
            if reply.status == 403 then reply.error(403, CommandError.Forbidden("delegation"))
            else reply.error(423, CommandError.Paused(List(Blocker.HumanControl)))
            None
        }.toMap
        begin <- healthy
        samples <- (1 to 60).toList.traverse(_ => h.s.tick().flatMap(at => healthy.map(at -> _)))
      yield
        assertEquals(replies.size, 20)
        assert(accepted.contains(targets.last))
        val finalPos = samples.last._2.tile
        assert(map.grid.isWalkable(finalPos))
        val winner = accepted.getOrElse(finalPos, fail(s"finished at $finalPos without a successful order"))
        val arrivedAt = samples.collectFirst { case (at, avatar) if avatar.tile == finalPos => at }
          .getOrElse(fail("never arrived at the winning target"))
        val arrivalDifference = arrivedAt.instant.toEpochMilli - winner.arriveAt.instant.toEpochMilli
        assert(arrivalDifference >= 0L && arrivalDifference <= 101L)
        val positions = begin.tile :: samples.map(_._2.tile)
        positions.zip(positions.tail).foreach { (previous, next) =>
          assert(previous.distanceTo(next) <= 1.0)
          assert(map.grid.isWalkable(next))
        }
        assert(samples.takeRight(3).forall(_._2.tile == finalPos))
    }
  }

  test("M20 twenty real gateway timeouts and reopenings clear paths and preserve the encounter sequence") {
    withAgentPage { (h, tab) =>
      for
        a <- h.agentActor
        observer <- h.s.watcher
        encounters <- (1 to 20).toList.foldLeftM(List.empty[Encounter]) { (previous, i) =>
          val target = if i % 2 == 1 then Tile(25, 20) else Tile(15, 20)
          for
            _ <- h.s.moveHuman(observer, justOutside)
            _ <- h.move(target).map(_.expect[MoveTicket])
            inside = Tile(20, 28)
            _ <- h.s.moveHuman(observer, inside)
            seenAt <- h.s.tick()
            _ <- h.s.ticks(2)
            before <- h.self
            active <- h.s.sightings(a)
            offline <- expireAgent(h, tab)
            absent <- h.s.views(h.id)
            sleeping <- h.s.sightings(a)
            _ <- h.s.moveHuman(observer, justOutside.next(Facing.S))
            gate <- h.gate
            _ <- tab.online
            returned <- h.self
            _ <- h.s.tick()
            after <- h.self
            retained <- h.s.sightings(a)
          yield
            val expected = previous :+ Encounter(EncounterSeq(i.toLong), observer.account.id, inside, seenAt)
            assertEquals(active, expected, s"round $i before timeout")
            assertEquals(sleeping, expected, s"round $i during timeout")
            assertEquals(retained, expected, s"round $i after reentry")
            assertEquals(offline.presence.worldPages, 1)
            assertEquals(absent, Nil)
            assertEquals(gate.blockers, List.empty[Blocker])
            assertEquals(returned.avatar.tile, before.avatar.tile)
            assertEquals(after.avatar, returned.avatar, s"round $i must resume without a path")
            retained
        }
      yield assertEquals(encounters.map(_.seq.value), (1L to 20L).toList)
    }
  }

  test("M21 observer receives real Roster frames with smooth Agent walking at completed tile boundaries") {
    withAgentPage { (h, _) =>
      Resource.eval(register(h.app)).flatMap(observer => page(h, observer.id).map(observer -> _)).use { (observer, tab) =>
        def atX(x: Double)(avatars: List[AvatarView]): Boolean =
          avatars.exists(a => a.accountId == h.id && math.abs(a.tile.x - x) <= epsilon)

        def throughX(x: Double): IO[List[List[AvatarView]]] =
          Stream.repeatEval(tab.frames.take.flatMap(IO.fromEither)).collect { case ServerFrame.Roster(avatars) => avatars }
            .takeThrough(avatars => !atX(x)(avatars)).compile.toList.timeout(5.seconds)
        for
          baseline <- tab.matching { case ServerFrame.Roster(avatars) if atX(origin.x)(avatars) => avatars }
          _ <- h.move().map(_.expect[MoveTicket])
          samples <- (1 to 10).toList.traverse { i =>
            h.s.tick() *> throughX(origin.x + i * 100 / 250)
          }
        yield
          val positions = (baseline :: samples.flatten).map { avatars =>
            assert(!avatars.exists(_.accountId == observer.id))
            val a = avatars.find(_.accountId == h.id).getOrElse(fail("observer lost a visible avatar"))
            assertEquals(a.controller, Controller.Agent(rules.hpMax))
            a.tile
          }
          assert(positions.size >= 11)
          positions.zip(positions.tail).foreach { (previous, next) =>
            assert(next.x >= previous.x)
            assert(next.distanceTo(previous) <= 1.0)
            assertEquals(next.y, origin.y)
          }
          near(positions.last, origin.copy(x = origin.x + 4))
      }
    }
  }

  test("M22 advance leaves pathless Human and Agent avatars alone and preserves keyboard allowance") {
    for
      s <- simulation()
      human <- s.player()
      agent <- s.player(kind = ActorKind.Agent)
      _ <- s.moveHuman(human, Tile(22, 20))
      viewsBefore <- s.world.avatars
      humanBefore <- s.self(human.account.id)
      agentBefore <- s.self(agent.account.id)
      at <- s.tick()
      viewsAfter <- s.world.avatars
      humanAfter <- s.self(human.account.id)
      agentAfter <- s.self(agent.account.id)
      walk <- s.world.walk(human.account.id, Facing.E).map(success)
      _ <- s.moveHuman(human, Tile(23, 20))
      sightings <- s.sightings(agent)
    yield
      assertEquals(viewsAfter.toSet, viewsBefore.toSet)
      assertEquals(humanAfter.avatar.controller, Controller.Human)
      assertEquals(humanAfter.mp, Vitals.regenMp(humanBefore.mp, start, at, rules))
      assertEquals(agentAfter, agentBefore)
      assert(walk.isInstanceOf[WalkResult.Accepted])
      assertEquals(sightings.map(_.accountId), List(human.account.id))
  }

  test("M23 exported world.move-to declares the schemas, errors and Agent operating constraints") {
    val manifest = ahc.ContractExport.toolsDocument
    def read[A: Decoder](json: Json, keys: String*): A =
      keys.foldLeft(manifest.hcursor.withFocus(_ => json): io.circe.ACursor)((cursor, key) => cursor.downField(key))
        .as[A].fold(error => fail(error.getMessage), identity)
    val move = read[Vector[Json]](manifest, "tools").find(read[String](_, "name") == "world.move-to")
      .getOrElse(fail("missing world.move-to"))
    assertEquals(read[String](move, "method"), "POST")
    assertEquals(read[String](move, "path"), "/api/v1/world/move-to")
    assertEquals(read[String](move, "auth"), "bearer")
    assert(read[Boolean](move, "gated"))
    assert(read[Boolean](move, "csrf"))
    assertEquals(read[String](move, "input", "body", "$ref"), "#/$defs/MoveToRequest")
    assertEquals(read[String](manifest, "$defs", "MoveToRequest", "properties", "target", "$ref"), "#/$defs/Tile")
    assertEquals(read[String](move, "output", "$ref"), "#/$defs/MoveTicket")
    val errors = read[Vector[Json]](move, "errors").map { error =>
      read[Int](error, "status") -> read[List[String]](error, "kinds")
    }.toMap
    Map(400 -> "Invalid", 403 -> "Forbidden", 409 -> "Conflict", 423 -> "Paused").foreach { (code, kind) =>
      assert(errors.get(code).exists(_.contains(kind)), s"missing $kind ($code)")
    }
    val description = read[String](move, "description")
    assert(description.startsWith(ahc.shared.AgentText.csrf))
    List("人类与 Agent", "半径 10 格", "可见区域", "可行走", "40 步",
      "0.5 MP", "MP 不足也不会被拒绝", "扣到 0", "每秒 4 格", "arriveAt", "预计到达时刻",
      "取代旧路径", "穿越会取消路径").foreach { phrase =>
      assert(description.contains(phrase), s"description is missing $phrase")
    }
  }
