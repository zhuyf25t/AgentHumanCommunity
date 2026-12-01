package ahc.services.realtime

import ahc.services.agent.api.AgentApi
import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth, MapLoader}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, ActorKind, AgentCredential, PairingCodeIssued, PairRequest}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.realtime.objects.{ServerFrame, TabRole}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.{Blocker, CommandError}
import ahc.shared.Blocker.{AgentOffline, HumanControl, NoWorldPage}
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Ref, Resource}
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

import java.nio.file.Path
import java.sql.{DriverManager, Statement}
import java.time.Instant
import java.util.UUID
import scala.concurrent.duration.*
import scala.util.Using

class GateSpec extends CatsEffectSuite:
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val rules = GameRules.default
  // The domain clock controls the real 45/60/90-second limits. Short wall-clock
  // intervals let the real Ping and sweep fibers observe each simulated instant.
  private val timing = GatewayTiming.from(rules).copy(ping = 30.millis, sweep = 10.millis)
  private val directory = "profile/directory"

  private val auditorium = ResourceSuiteLocalFixture("gate map",
    Resource.eval(MapLoader.load(Path.of("../assets/map/m0-auditorium.tmj"))))
  private val database = ResourceSuiteLocalFixture("gate database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_gate_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](f: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { connection =>
        Using.resource(connection.createStatement())(f)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      admin { statement =>
        statement.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
        val sep = if db.url.contains("?") then "&" else "?"
        Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${sep}currentSchema=$schema,public",
          db.user, db.password, None)
      }
    }
  })
  override def munitFixtures = List(auditorium, database)

  private case class Reply(status: Int, body: String, cookie: Option[String]):
    override def toString: String = s"HTTP $status"
    def as[A: Decoder]: A = decode[A](body).getOrElse(fail(s"unexpected body for HTTP $status"))
    def expect[A: Decoder]: A =
      assertEquals(status, 200)
      as[A]
    def error(code: Int, reason: CommandError): Unit =
      assertEquals(status, code)
      assertEquals(as[CommandError], reason)

  private def request(app: HttpApp[IO], path: String, method: Method = Method.GET, body: Option[Json] = None,
      header: Option[Header.Raw] = None, csrf: Boolean = true): IO[Reply] =
    val base = Request[IO](method, Uri.unsafeFromString("/api/v1/" + path))
    val entity = body.fold(base)(json => base.withEntity(json.noSpaces)
      .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val authenticated = header.fold(entity)(value => entity.putHeaders(value))
    val req = if csrf && method == Method.POST then authenticated.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1"))
              else authenticated
    app.run(req).flatMap { response =>
      response.as[String].map(raw => Reply(response.status.code, raw, response.cookies.find(_.name == "ahc_session").map(_.content)))
    }

  private case class Credentials(id: AccountId, human: Header.Raw, agent: Header.Raw):
    override def toString: String = "Credentials(<redacted>)"

  private def registerAndPair(app: HttpApp[IO]): IO[Credentials] =
    val handle = "gate_" + UUID.randomUUID().toString.take(8)
    val registration = Json.obj("handle" -> handle.asJson, "email" -> (handle + "@example.invalid").asJson,
      "password" -> UUID.randomUUID().toString.asJson)
    for
      registered <- request(app, "identity/register", Method.POST, Some(registration))
      id = registered.expect[Actor].account.id
      cookie = registered.cookie.getOrElse(fail("missing session cookie"))
      human = Header.Raw(CIString("Cookie"), s"ahc_session=$cookie")
      code <- request(app, "identity/pairing-code", Method.POST, header = Some(human))
      paired <- request(app, "identity/agent/pair", Method.POST, Some(PairRequest(code.expect[PairingCodeIssued].code).asJson))
      agent = Header.Raw(CIString("Authorization"), "Bearer " + paired.expect[AgentCredential].token.value)
    yield Credentials(id, human, agent)

  private case class Scenario(clock: Ref[IO, Timestamp], world: WorldApi, gateway: Gateway, app: HttpApp[IO], user: Credentials):
    def id = user.id
    def advance(seconds: Long): IO[Timestamp] = clock.updateAndGet(_.plusSeconds(seconds))
    def agent(path: String, method: Method = Method.GET, body: Option[Json] = None): IO[Reply] =
      request(app, path, method, body, Some(user.agent))
    def human(path: String, method: Method = Method.GET): IO[Reply] =
      request(app, path, method, header = Some(user.human))
    def delegate(kind: ActorKind): IO[AgentGate] =
      request(app, "world/delegation", Method.POST, Some(DelegationRequest(kind).asJson), Some(user.human)).map(_.expect[AgentGate])
    def open: IO[Unit] =
      delegate(ActorKind.Agent) *> agent(directory).map(r => assertEquals(r.status, 200))

  private def runtime(clock: Ref[IO, Timestamp]): Resource[IO, (WorldApi, Gateway, HttpApp[IO])] =
    for
      world <- Resource.eval(WorldApi.live(auditorium(), database(), clock.get))
      gateway <- Gateway.live(world, timing, clock.get)
      identity = IdentityApi.live(database())
      services <- Resource.eval(Main.chatAndSocial(database(), world))
      (chat, social) = services
      builder <- Resource.eval(WebSocketBuilder2[IO])
      app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(database()), world, gateway,
        chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
    yield (world, gateway, app)

  private def scenario: Resource[IO, Scenario] =
    for
      clock <- Resource.eval(Ref.of[IO, Timestamp](start))
      server <- runtime(clock)
      (world, gateway, app) = server
      user <- Resource.eval(registerAndPair(app))
    yield Scenario(clock, world, gateway, app, user)

  private def gateTest(name: String)(run: Scenario => IO[Unit]): Unit = test(name) { scenario.use(run) }

  private def until[A, B](queue: Queue[IO, A])(choose: PartialFunction[A, B]): IO[B] =
    Stream.repeatEval(queue.take).collect(choose).take(1).compile.lastOrError.timeout(5.seconds)

  private case class Page(welcome: ServerFrame.Welcome, firstStatus: SelfStatus, frames: Queue[IO, ServerFrame],
      pongs: Queue[IO, Timestamp]):
    def nextGate: IO[AgentGate] = until(frames) { case ServerFrame.GateChanged(gate) => gate }

    // A Pong at each intermediate time keeps the tab live as simulated time moves.
    def advance(s: Scenario, seconds: Int): IO[Unit] =
      (0 until seconds by 20).toList.traverse_ { elapsed =>
        s.advance(math.min(20, seconds - elapsed).toLong).flatMap { at =>
          until(pongs) { case acknowledged if acknowledged == at => () }
        }
      }

    // A temporary second page brackets the observation with real, ordered gate frames.
    // Both markers work for Pilot and Monitor without moving the avatar or advancing time.
    def pendingGates(s: Scenario): IO[List[AgentGate]] =
      def untilPageCount(count: Int): IO[List[AgentGate]] =
        Stream.repeatEval(frames.take).collect { case ServerFrame.GateChanged(gate) => gate }
          .takeWhile(_.presence.worldPages != count).compile.toList.timeout(5.seconds)
      for
        beforeJoin <- s.gateway.session(s.id).use(_ => untilPageCount(2))
        beforeLeave <- untilPageCount(1)
      yield beforeJoin ++ beforeLeave

  private def page(s: Scenario): Resource[IO, Page] =
    for
      session <- s.gateway.session(s.id)
      (send, receive) = session
      frames <- Resource.eval(Queue.unbounded[IO, ServerFrame])
      pongs <- Resource.eval(Queue.unbounded[IO, Timestamp])
      pump = send.evalMap {
        case ping: WebSocketFrame.Ping =>
          s.clock.get.flatMap { at =>
            Stream.emit(WebSocketFrame.Pong(ping.data): WebSocketFrame).through(receive).compile.drain *> pongs.offer(at)
          }
        case frame: WebSocketFrame.Text => IO.fromEither(decode[ServerFrame](frame.str)).flatMap(frames.offer)
        case _ => IO.unit
      }.compile.drain
      _ <- Resource.make(pump.start)(_.cancel)
      welcome <- Resource.eval(until(frames) { case w: ServerFrame.Welcome => w })
      initial <- Resource.eval(until(frames) { case ServerFrame.Status(status) => status })
      tab = Page(welcome, initial, frames, pongs)
      _ <- Resource.eval(tab.nextGate.map(g => assertEquals(g, welcome.gate)))
    yield tab

  // Start the observation after the connect, delegation and online notifications.
  private def openPage(s: Scenario): Resource[IO, Page] = page(s).evalTap { p =>
    for
      _ <- s.open
      offline <- p.nextGate
      online <- p.nextGate
    yield
      assertEquals(offline.blockers, List(AgentOffline))
      assertEquals(online.blockers, List.empty[Blocker])
  }

  gateTest("G1 a blocked directory request records the authenticated Agent before checking all blockers") { s =>
    for
      denied <- s.agent(directory)
      seen <- s.world.agentLastSeen(s.id)
      gate <- s.agent("agent/gate").map(_.expect[AgentGate])
    yield
      denied.error(423, CommandError.Paused(List(NoWorldPage, HumanControl)))
      assertEquals(seen, Some(start))
      assertEquals(gate.presence.agentLastSeen, Some(start))
      assertEquals(gate.blockers, List(NoWorldPage, HumanControl))
  }

  gateTest("G2 identity/me and agent/gate are exempt and each advances seen to its request time") { s =>
    for
      me <- s.agent("identity/me")
      first <- s.world.agentLastSeen(s.id)
      later <- s.advance(11)
      gate <- s.agent("agent/gate").map(_.expect[AgentGate])
    yield
      assertEquals(me.expect[Actor].via, ActorKind.Agent)
      assertEquals(first, Some(start))
      assertEquals(gate.presence.agentLastSeen, Some(later))
      assertEquals(gate.blockers, List(NoWorldPage, HumanControl))
  }

  gateTest("G3 delegating on a Pilot tab and the first Agent request each notify the world page") { s =>
    page(s).use { p =>
      for
        delegated <- s.delegate(ActorKind.Agent)
        first <- p.nextGate
        directoryReply <- s.agent(directory)
        second <- p.nextGate
        _ <- page(s).use { other =>
          for
            joined <- p.nextGate
            closed <- s.delegate(ActorKind.Human)
            pilotFrame <- p.nextGate
            occupiedFrame <- other.nextGate
          yield
            assertEquals(other.welcome.role, TabRole.Monitor)
            assertEquals(joined.presence.worldPages, 2)
            assertEquals(closed.blockers, List(HumanControl))
            assertEquals(pilotFrame, closed)
            assertEquals(occupiedFrame, closed)
        }
      yield
        assertEquals(p.welcome.role, TabRole.Pilot)
        assertEquals(delegated.blockers, List(AgentOffline))
        assertEquals(first, delegated)
        assertEquals(directoryReply.status, 200)
        assertEquals(second.blockers, List.empty[Blocker])
        assertEquals(second.presence.agentLastSeen, Some(start))
    }
  }

  gateTest("G4 a background page answering Pong and an Agent polling every 30 seconds stay active for six minutes") { s =>
    openPage(s).use { p =>
      for
        _ <- (1 to 12).toList.traverse_ { _ =>
          p.advance(s, 30) *> s.agent(directory).map(r => assertEquals(r.status, 200))
        }
        extra <- p.pendingGates(s)
        gate <- s.gateway.gate(s.id)
      yield
        assertEquals(extra, List.empty[AgentGate])
        assertEquals(gate.presence.worldPages, 1)
        assertEquals(gate.presence.agentLastSeen, Some(start.plusSeconds(360)))
        assertEquals(gate.blockers, List.empty[Blocker])
    }
  }

  gateTest("G5 closing the last page permits second 89 and refuses at the exact 90-second deadline") { s =>
    for
      _ <- openPage(s).use(_ => IO.unit)
      grace <- s.gateway.gate(s.id)
      _ <- s.advance(89)
      allowed <- s.agent(directory)
      _ <- s.advance(1)
      expired <- s.agent(directory)
    yield
      assertEquals(grace.presence.worldPages, 0)
      assertEquals(grace.presence.browserGraceUntil, Some(start.plusSeconds(90)))
      assertEquals(allowed.status, 200)
      expired.error(423, CommandError.Paused(List(NoWorldPage)))
  }

  gateTest("G6 reconnecting during grace clears the deadline and stays active past the old expiry") { s =>
    for
      _ <- openPage(s).use(_ => IO.unit)
      _ <- s.advance(30)
      _ <- page(s).use { p =>
        for
          _ <- p.advance(s, 30)
          at60 <- s.agent(directory)
          _ <- p.advance(s, 60)
          at120 <- s.agent(directory)
        yield
          assertEquals(p.welcome.gate.blockers, List.empty[Blocker])
          assertEquals(p.welcome.gate.presence.browserGraceUntil, None)
          assertEquals(p.welcome.gate.presence.worldPages, 1)
          assertEquals(at60.status, 200)
          assertEquals(at120.status, 200)
      }
    yield ()
  }

  gateTest("G7 the sweep sends one AgentOffline at 60 seconds and an Agent request reopens the gate") { s =>
    openPage(s).use { p =>
      for
        _ <- p.advance(s, 59)
        early <- p.pendingGates(s)
        _ <- p.advance(s, 1)
        offline <- p.nextGate
        _ <- p.advance(s, 5)
        later <- p.pendingGates(s)
        active <- s.agent(directory)
        online <- p.nextGate
        extra <- p.pendingGates(s)
      yield
        assertEquals(early, List.empty[AgentGate])
        assertEquals(offline.blockers, List(AgentOffline))
        assertEquals(offline.presence.agentLastSeen, Some(start))
        assertEquals(later, List.empty[AgentGate])
        assertEquals(active.status, 200)
        assertEquals(online.blockers, List.empty[Blocker])
        assertEquals(extra, List.empty[AgentGate])
    }
  }

  gateTest("G8 taking and returning Human control broadcasts each change and preserves the gate exemption") { s =>
    openPage(s).use { p =>
      for
        toHuman <- s.delegate(ActorKind.Human)
        closed <- p.nextGate
        denied <- s.agent(directory)
        exempt <- s.agent("agent/gate").map(_.expect[AgentGate])
        toAgent <- s.delegate(ActorKind.Agent)
        opened <- p.nextGate
        allowed <- s.agent(directory)
        extra <- p.pendingGates(s)
      yield
        assertEquals(closed, toHuman)
        assertEquals(closed.blockers, List(HumanControl))
        denied.error(423, CommandError.Paused(List(HumanControl)))
        assertEquals(exempt.blockers, List(HumanControl))
        assertEquals(opened, toAgent)
        assertEquals(opened.blockers, List.empty[Blocker])
        assertEquals(allowed.status, 200)
        assertEquals(extra, List.empty[AgentGate])
    }
  }

  gateTest("G9 new world and gateway load delegation from PostgreSQL and start with no Agent seen") { s =>
    for
      _ <- s.delegate(ActorKind.Agent)
      _ <- s.agent("agent/gate").map(r => assertEquals(r.status, 200))
      previous <- s.world.agentLastSeen(s.id)
      _ <- runtime(s.clock).use { (world, gateway, app) =>
        for
          persisted <- world.delegation(s.id)
          seen <- world.agentLastSeen(s.id)
          closed <- gateway.gate(s.id)
          active <- request(app, "agent/gate", header = Some(s.user.agent)).map(_.expect[AgentGate])
        yield
          assertEquals(previous, Some(start))
          assertEquals(persisted, ActorKind.Agent)
          assertEquals(seen, None)
          assertEquals(closed.blockers, List(NoWorldPage, AgentOffline))
          assertEquals(active.blockers, List(NoWorldPage))
          assertEquals(active.presence.agentLastSeen, Some(start))
      }
    yield ()
  }

  gateTest("G10 delegation before first entry creates the avatar with its spawn position and default MP") { s =>
    val id = s.id.value
    val spawn = auditorium().meta.spawn
    def row = sql"SELECT tile_x, tile_y, mp, delegation FROM avatars WHERE account_id = $id"
      .query[(Int, Int, Double, String)].option.transact(database())
    for
      before <- row
      initial <- s.world.delegation(s.id)
      _ <- s.delegate(ActorKind.Agent)
      after <- row
      _ <- s.agent("agent/gate").map(_.expect[AgentGate])
      _ <- page(s).use { p =>
        IO {
          assertEquals(p.firstStatus.avatar.pos, spawn.center)
          assertEquals(p.firstStatus.mp, rules.mpMax)
        }
      }
    yield
      assertEquals(before, None)
      assertEquals(initial, ActorKind.Human)
      assertEquals(after, Some((spawn.x, spawn.y, rules.mpMax.value, "agent")))
  }

  gateTest("G11 a revoked credential returns 401 and cannot defer the AgentOffline notification") { s =>
    openPage(s).use { p =>
      for
        revoked <- s.human("identity/agent/revoke", Method.POST)
        _ <- p.advance(s, 59)
        old <- s.agent(directory)
        seen <- s.world.agentLastSeen(s.id)
        _ <- p.advance(s, 1)
        gate <- p.nextGate
      yield
        assertEquals(revoked.status, 204)
        old.error(401, CommandError.Unauthenticated)
        assertEquals(seen, Some(start))
        assertEquals(gate.blockers, List(AgentOffline))
    }
  }

  gateTest("G12 all four Human-only endpoints return 403 before the gate, update seen and preserve state") { s =>
    val attempts = List(
      s.agent("identity/pairing-code", Method.POST),
      s.agent("identity/agent/revoke", Method.POST),
      s.agent("identity/agent"),
      s.agent("world/delegation", Method.POST, Some(DelegationRequest(ActorKind.Agent).asJson))
    )
    for
      _ <- attempts.traverse_ { attempt =>
        for
          at <- s.advance(1)
          denied <- attempt
          seen <- s.world.agentLastSeen(s.id)
        yield
          denied.error(403, CommandError.Forbidden("humanOnly"))
          assertEquals(seen, Some(at))
      }
      setting <- s.world.delegation(s.id)
      codes <- sql"SELECT count(*) FROM pairing_codes WHERE account_id = ${s.id.value}".query[Long].unique.transact(database())
      valid <- s.agent("identity/me")
    yield
      assertEquals(setting, ActorKind.Human)
      assertEquals(codes, 0L)
      assertEquals(valid.expect[Actor].via, ActorKind.Agent)
  }

  gateTest("G13 Human reads bypass the gate and do not mark the Agent online") { s =>
    for
      closed <- s.delegate(ActorKind.Agent)
      _ <- List(directory, "social/relations", "chat/inbox").traverse_(path =>
        s.human(path).map(r => assertEquals(r.status, 200, path)))
      gate <- s.human("agent/gate").map(_.expect[AgentGate])
    yield
      assertEquals(closed.blockers, List(NoWorldPage, AgentOffline))
      assertEquals(gate, closed)
      assertEquals(gate.presence.agentLastSeen, None)
  }

  gateTest("G14 public world info ignores an optional Agent credential and does not update seen") { s =>
    for
      anonymous <- request(s.app, "world/info")
      bearer <- s.agent("world/info")
      seen <- s.world.agentLastSeen(s.id)
    yield
      assertEquals(anonymous.expect[WorldInfo], bearer.expect[WorldInfo])
      assertEquals(seen, None)
  }

  gateTest("G15 changing delegation requires CSRF, a valid body and a valid session") { s =>
    val valid = Some(DelegationRequest(ActorKind.Agent).asJson)
    for
      csrf <- request(s.app, "world/delegation", Method.POST, valid, Some(s.user.human), csrf = false)
      malformed <- request(s.app, "world/delegation", Method.POST, Some(Json.obj("delegation" -> "invalid".asJson)), Some(s.user.human))
      anonymous <- request(s.app, "world/delegation", Method.POST, valid)
      actual <- s.world.delegation(s.id)
    yield
      csrf.error(403, CommandError.Forbidden("csrf"))
      assertEquals(malformed.status, 400)
      anonymous.error(401, CommandError.Unauthenticated)
      assertEquals(actual, ActorKind.Human)
  }

  gateTest("G16 twenty concurrent Agent reads and a Human takeover linearize within five seconds") { s =>
    openPage(s).use { p =>
      for
        barrier <- CyclicBarrier[IO](21)
        read = barrier.await *> (IO.monotonic, s.agent(directory), IO.monotonic).tupled
        change = barrier.await *> (IO.monotonic, s.delegate(ActorKind.Human), IO.monotonic).tupled
        both <- (List.fill(20)(read).parSequence, change).parTupled.timeout(5.seconds)
        (reads, (switchStart, delegated, switchEnd)) = both
        gates <- p.pendingGates(s)
        finalGate <- s.gateway.gate(s.id)
        after <- s.agent(directory)
      yield
        assertEquals(reads.size, 20)
        reads.foreach { (began, reply, ended) =>
          if reply.status == 423 then reply.error(423, CommandError.Paused(List(HumanControl)))
          else assertEquals(reply.status, 200)
          if ended < switchStart then assertEquals(reply.status, 200)
          if began > switchEnd then assertEquals(reply.status, 423)
        }
        // A single transition must fit all observed request intervals: each open
        // request started before it and each closed request finished after it.
        val openStarts = reads.collect { case (begin, r, _) if r.status == 200 => begin }
        val closedEnds = reads.collect { case (_, r, end) if r.status == 423 => end }
        assert((switchStart :: openStarts).max <= (switchEnd :: closedEnds).min)
        assertEquals(delegated.blockers, List(HumanControl))
        assertEquals(gates, List(finalGate))
        assertEquals(finalGate.blockers, List(HumanControl))
        after.error(423, CommandError.Paused(List(HumanControl)))
    }
  }
