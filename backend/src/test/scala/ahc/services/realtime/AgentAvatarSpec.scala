package ahc.services.realtime

import ahc.services.agent.api.AgentApi
import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth, MapLoader}
import ahc.services.chat.objects.{Author, Message, SendRequest}
import ahc.services.chat.objects.ChatTypes.MessageBody
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, ActorKind, AgentCredential, PairingCodeIssued, PairRequest}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.realtime.objects.{ClientFrame, ServerFrame, TabRole}
import ahc.services.social.objects.{AcquaintRequest, Invitation, InvitationSubject, Relations, RespondRequest}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.services.world.objects.WorldTypes.Hp
import ahc.shared.{Blocker, CommandError}
import ahc.shared.Blocker.{AgentOffline, HumanControl, NoWorldPage}
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{CyclicBarrier, Queue}
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import fs2.{Pipe, Stream}
import io.circe.{Decoder, Json}
import io.circe.parser.{decode, parse}
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.http4s.websocket.WebSocketFrame
import org.typelevel.ci.CIString

import java.nio.file.Path
import java.sql.{DriverManager, Statement}
import java.time.{Instant, OffsetDateTime, ZoneOffset}
import java.util.UUID
import scala.concurrent.duration.*
import scala.util.Using

class AgentAvatarSpec extends CatsEffectSuite:
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val rules = GameRules.default
  private val timing = GatewayTiming.from(rules).copy(ping = 25.millis, roster = 25.millis, sweep = 10.millis)
  private val directory = "profile/directory"
  private val east = Tile(62, 35)
  private val west = Tile(60, 35)

  private val map = ResourceSuiteLocalFixture("avatar map",
    Resource.eval(MapLoader.load(Path.of("../assets/map/m0-auditorium.tmj"))))
  private val database = ResourceSuiteLocalFixture("avatar database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_avatar_" + UUID.randomUUID().toString.replace("-", "")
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
  override def munitFixtures = List(map, database)

  // CatsEffectSuite derives its outer watchdog from this timeout. L14 runs fifty real database cycles.
  override def munitIOTimeout: Duration = 89.seconds

  private case class Reply(status: Int, body: String, cookie: Option[String]):
    override def toString: String = s"HTTP $status"
    def expect[A: Decoder]: A =
      assertEquals(status, 200)
      decoded[A]
    def error(code: Int, reason: CommandError): Unit =
      assertEquals(status, code)
      assertEquals(decoded[CommandError], reason)
    private def decoded[A: Decoder]: A =
      decode[A](body).getOrElse(fail(s"unexpected body for HTTP $status"))

  private def request(app: HttpApp[IO], path: String, method: Method = Method.GET, body: Option[Json] = None,
      auth: Option[Header.Raw] = None): IO[Reply] =
    val base = Request[IO](method, Uri.unsafeFromString("/api/v1/" + path))
    val entity = body.fold(base)(json => base.withEntity(json.noSpaces)
      .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val authenticated = auth.fold(entity)(header => entity.putHeaders(header))
    val req = if method == Method.POST then authenticated.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1"))
              else authenticated
    app.run(req).flatMap { response =>
      response.as[String].map(raw =>
        Reply(response.status.code, raw, response.cookies.find(_.name == Auth.sessionCookie).map(_.content)))
    }

  private case class Human(id: AccountId, cookie: Header.Raw):
    override def toString: String = s"Human($id)"

  private def register(app: HttpApp[IO]): IO[Human] =
    IO(UUID.randomUUID()).flatMap { nonce =>
      val handle = "avatar_" + nonce.toString.take(8)
      val registration = Json.obj("handle" -> handle.asJson, "email" -> (handle + "@example.invalid").asJson,
        "password" -> nonce.toString.asJson)
      request(app, "identity/register", Method.POST, Some(registration)).map { reply =>
        val cookie = reply.cookie.getOrElse(fail("missing session cookie"))
        Human(reply.expect[Actor].account.id, Header.Raw(CIString("Cookie"), s"${Auth.sessionCookie}=$cookie"))
      }
    }

  private def pair(app: HttpApp[IO], human: Human): IO[Header.Raw] =
    for
      issued <- request(app, "identity/pairing-code", Method.POST, auth = Some(human.cookie))
      paired <- request(app, "identity/agent/pair", Method.POST, Some(PairRequest(issued.expect[PairingCodeIssued].code).asJson))
    yield Header.Raw(CIString("Authorization"), "Bearer " + paired.expect[AgentCredential].token.value)

  private case class Runtime(clock: Ref[IO, Timestamp], world: WorldApi, gateway: Gateway, liveAuth: Auth,
      appWithAuth: Auth => HttpApp[IO]):
    val app: HttpApp[IO] = appWithAuth(liveAuth)

  private def runtime(clock: Ref[IO, Timestamp]): Resource[IO, Runtime] =
    for
      world <- Resource.eval(WorldApi.live(map(), database(), clock.get))
      gateway <- Gateway.live(world, timing, clock.get)
      identity = IdentityApi.live(database())
      services <- Resource.eval(Main.chatAndSocial(database(), world))
      (chat, social) = services
      builder <- Resource.eval(WebSocketBuilder2[IO])
      build = (auth: Auth) => ApiRouter.httpApp(auth, identity, ProfileApi.live(database()), world, gateway,
        chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
    yield Runtime(clock, world, gateway, Auth.live(identity, gateway), build)

  private case class Stored(tile: Tile, mp: Mp, hp: Int, at: Timestamp, delegation: String)

  private case class Scenario(server: Runtime, human: Human, bearer: Header.Raw):
    override def toString: String = s"Scenario(${human.id})"
    def id: AccountId = human.id
    def world: WorldApi = server.world
    def gate: IO[AgentGate] = server.gateway.gate(id)
    def avatar: IO[SelfStatus] =
      world.selfStatus(id).map(_.getOrElse(fail("expected online avatar")))
    def appearances: IO[List[AvatarView]] = world.avatars.map(_.filter(_.accountId == id))
    def awaitDeparture: IO[Unit] =
      Stream.repeatEval(appearances).metered(5.millis).filter(_.isEmpty)
        .take(1).compile.drain.timeout(5.seconds)
    def delegate(kind: ActorKind): IO[AgentGate] =
      request(server.app, "world/delegation", Method.POST, Some(DelegationRequest(kind).asJson), Some(human.cookie))
        .map(_.expect[AgentGate])
    def agent(path: String = directory): IO[Reply] =
      request(server.app, path, auth = Some(bearer))
    def teleport(target: Tile, kind: ActorKind): IO[Reply] =
      teleportWith(server.app, target, if kind == ActorKind.Agent then bearer else human.cookie)
    def teleportWith(app: HttpApp[IO], target: Tile, auth: Header.Raw): IO[Reply] =
      request(app, "world/teleport", Method.POST, Some(TeleportRequest(target).asJson), Some(auth))
    def seedHp(hp: Int, at: Timestamp): IO[Unit] =
      val time = at.instant.atOffset(ZoneOffset.UTC)
      sql"UPDATE avatars SET hp = $hp, vitals_at = $time WHERE account_id = ${id.value}"
        .update.run.transact(database()).map(count => assertEquals(count, 1))
    def stored: IO[Stored] =
      sql"SELECT tile_x, tile_y, mp, hp, vitals_at, delegation FROM avatars WHERE account_id = ${id.value}"
        .query[(Int, Int, Double, Int, OffsetDateTime, String)].unique.transact(database()).map {
          (x, y, mp, hp, at, delegation) => Stored(Tile(x, y), Mp(mp), hp, Timestamp.fromInstant(at.toInstant), delegation)
        }
    def countRows: IO[Long] =
      sql"SELECT count(*) FROM avatars WHERE account_id = ${id.value}".query[Long].unique.transact(database())

  private def scenario: Resource[IO, Scenario] =
    for
      clock <- Resource.eval(Ref.of[IO, Timestamp](start))
      server <- runtime(clock)
      human <- Resource.eval(register(server.app))
      bearer <- Resource.eval(pair(server.app, human))
    yield Scenario(server, human, bearer)

  private def avatarTest(name: String)(run: Scenario => IO[Unit]): Unit = test(name) { scenario.use(run) }

  private case class Received(frame: ServerFrame, wire: Json)
  private case class Opening(gate: AgentGate, status: SelfStatus, preceding: List[Received])

  private case class Page(frames: Queue[IO, Either[Throwable, Received]], pongs: Queue[IO, Timestamp],
      receive: Pipe[IO, WebSocketFrame, Unit]):
    private def next: IO[Received] = frames.take.flatMap(IO.fromEither)
    def welcome(role: TabRole): IO[AgentGate] = next.map {
      case Received(ServerFrame.Welcome(actual, _, gate), _) =>
        assertEquals(actual, role)
        gate
      case other => fail(s"expected Welcome first, got ${other.frame}")
    }
    def nextStatus: IO[SelfStatus] = next.map {
      case Received(ServerFrame.Status(self), _) => self
      case other => fail(s"expected Status immediately after Welcome, got ${other.frame}")
    }
    def through(stop: Received => Boolean): IO[List[Received]] =
      Stream.repeatEval(next).takeThrough(received => !stop(received)).compile.toList.timeout(5.seconds)
    def until[A](select: PartialFunction[Received, A]): IO[A] =
      through(select.isDefinedAt).map(seen => select(seen.last))
    def gate(blockers: List[Blocker]): IO[AgentGate] =
      until { case Received(ServerFrame.GateChanged(g), _) if g.blockers == blockers => g }
    def roleThenGate(role: TabRole, expected: AgentGate): IO[List[Received]] =
      for
        preceding <- through {
          case Received(ServerFrame.RoleChanged(actual), _) if actual == role => true
          case _ => false
        }
        frame <- next.timeout(5.seconds)
      yield
        assertEquals(frame.frame, ServerFrame.GateChanged(expected))
        preceding.init
    def opening: IO[Opening] =
      def openGate(received: Received): Boolean = received.frame match
        case ServerFrame.GateChanged(gate) => gate.blockers.isEmpty
        case _ => false
      def status(received: Received): Boolean = received.frame.isInstanceOf[ServerFrame.Status]
      for
        first <- through(frame => openGate(frame) || status(frame))
        second <- through(if openGate(first.last) then status else openGate)
      yield
        val gateAndStatus = List(first.last.frame, second.last.frame)
        val gate = gateAndStatus.collectFirst { case ServerFrame.GateChanged(gate) => gate }.get
        val self = gateAndStatus.collectFirst { case ServerFrame.Status(self) => self }.get
        Opening(gate, self, first.init ++ second.init)
    def seenAt(at: Timestamp): IO[Unit] =
      Stream.repeatEval(pongs.take).filter(_ == at).take(1).compile.drain.timeout(5.seconds)
    def send(frame: ClientFrame): IO[Unit] =
      push(receive, WebSocketFrame.Text(frame.asJson.noSpaces))

  private def push(receive: Pipe[IO, WebSocketFrame, Unit], frame: WebSocketFrame): IO[Unit] =
    Stream.emit(frame).through(receive).compile.drain

  private def page(server: Runtime, id: AccountId): Resource[IO, Page] =
    for
      session <- server.gateway.session(id)
      (send, receive) = session
      frames <- Resource.eval(Queue.unbounded[IO, Either[Throwable, Received]])
      pongs <- Resource.eval(Queue.unbounded[IO, Timestamp])
      pump = send.evalMap {
        case ping: WebSocketFrame.Ping =>
          server.clock.get.flatMap(at => push(receive, WebSocketFrame.Pong(ping.data)) *> pongs.offer(at))
        case text: WebSocketFrame.Text =>
          IO.fromEither(parse(text.str)).flatMap { json =>
            IO.fromEither(json.as[ServerFrame]).flatMap(frame => frames.offer(Right(Received(frame, json))))
          }
        case close: WebSocketFrame.Close => IO.raiseError(new AssertionError(s"unexpected close ${close.closeCode}"))
        case _ => IO.unit
      }.compile.drain.handleErrorWith(error => frames.offer(Left(error)))
      _ <- Resource.make(pump.start)(_.cancel)
    yield Page(frames, pongs, receive)

  private def advance(server: Runtime, seconds: Int, pages: Page*): IO[Timestamp] =
    (0 until seconds by 20).toList.traverse_ { elapsed =>
      server.clock.updateAndGet(_.plusSeconds(math.min(20, seconds - elapsed).toLong))
        .flatMap(at => pages.toList.parTraverse_(_.seenAt(at)))
    } *> server.clock.get

  private def openMonitor(s: Scenario): Resource[IO, (Page, SelfStatus)] =
    Resource.eval(s.delegate(ActorKind.Agent)) *> onlineMonitor(s)

  private def onlineMonitor(s: Scenario): Resource[IO, (Page, SelfStatus)] =
    page(s.server, s.id).evalMap { p =>
      for
        offline <- p.welcome(TabRole.Monitor)
        _ = assertEquals(offline.blockers, List[Blocker](AgentOffline))
        reply <- s.agent()
        entered <- p.opening.map(_.status)
      yield
        assertEquals(reply.status, 200)
        (p, entered)
    }

  private def assertNoStatus(frames: List[Received]): Unit =
    assert(!frames.exists(_.frame.isInstanceOf[ServerFrame.Status]), "unexpected Status")

  avatarTest("L3 enters and is rendered as Agent, L4 sweep persists departure, L5 first teleport re-enters") { s =>
    Resource.eval(register(s.server.app)).flatMap { viewer =>
      (page(s.server, viewer.id), page(s.server, s.id)).tupled
    }.use { (observer, monitored) =>
      for
        _ <- observer.welcome(TabRole.Pilot) *> observer.nextStatus
        _ <- monitored.welcome(TabRole.Pilot)
        human <- monitored.nextStatus
        offline <- s.delegate(ActorKind.Agent)
        _ <- monitored.roleThenGate(TabRole.Monitor, offline)
        absent <- s.appearances
        gateReply <- s.agent("agent/gate")
        directoryReply <- s.agent()
        entry <- monitored.opening
        wire <- observer.until {
          case Received(ServerFrame.Roster(avatars), json)
              if avatars.exists(a => a.accountId == s.id && a.controller == Controller.Agent(rules.hpMax)) => json
        }
        moved <- s.teleport(east, ActorKind.Agent).map(_.expect[SelfStatus])
        _ <- advance(s.server, 59, monitored, observer)
        beforeTimeout <- s.gate
        // Spend without refreshing Agent activity so the departure must save a non-default MP balance.
        spent <- s.world.spend(s.id, Mp(12)).map(_.fold(error => fail(s"unexpected spend failure $error"), identity))
        stillOnline <- s.avatar
        at <- advance(s.server, 1, monitored, observer)
        timedOut <- monitored.gate(List(AgentOffline))
        _ <- observer.until { case Received(ServerFrame.Gone(id), _) if id == s.id => () }
        roster <- observer.until {
          case Received(ServerFrame.Roster(avatars), _) => avatars
        }
        left <- s.appearances
        stored <- s.stored
        later <- advance(s.server, 1, monitored, observer)
        resumed <- s.teleport(east, ActorKind.Agent).map(_.expect[SelfStatus])
        reentry <- monitored.opening
        current <- s.avatar
      yield
        assertEquals(human.avatar.controller, Controller.Human)
        assertEquals(offline.blockers, List[Blocker](AgentOffline))
        assertEquals(absent, Nil)
        assertEquals(gateReply.expect[AgentGate].blockers, List.empty[Blocker])
        assertEquals(directoryReply.status, 200)
        assertEquals(entry.gate.blockers, List.empty[Blocker])
        assertEquals(entry.status.avatar.controller, Controller.Agent(Hp(100)))
        val avatars = wire.hcursor.get[List[Json]]("avatars").fold(error => fail(error.getMessage), identity)
        val rawAvatar = avatars.find(_.hcursor.get[AccountId]("accountId").toOption.contains(s.id))
          .getOrElse(fail("observer roster is missing the avatar"))
        assertEquals(rawAvatar.hcursor.get[Json]("controller").toOption,
          Some(Json.obj("kind" -> Json.fromString("Agent"), "hp" -> Json.fromInt(100))))
        assertEquals(beforeTimeout.blockers, List.empty[Blocker])
        assertEquals(stillOnline.avatar.tile, moved.avatar.tile)
        assertEquals(timedOut.presence.agentLastSeen, Some(at.plusSeconds(-60)))
        assert(!roster.exists(_.accountId == s.id))
        assertEquals(left, Nil)
        assertEquals(stillOnline.mp, spent.mp)
        val expectedMp = Vitals.regenMp(spent.mp, at.plusSeconds(-1), at, rules)
        assertEquals(stored, Stored(east, expectedMp, 100, at, "agent"))
        assertEquals(reentry.gate.blockers, List.empty[Blocker])
        assert(!reentry.preceding.exists {
          case Received(ServerFrame.GateChanged(gate), _) => gate.blockers == List(AgentOffline)
          case _ => false
        }, "AgentOffline was sent more than once")
        assertEquals(reentry.status.avatar.tile, stored.tile)
        assertEquals(reentry.status.mp, Vitals.regenMp(stored.mp, stored.at, later, rules))
        assertEquals(resumed, current)
        assertEquals(resumed.mp, reentry.status.mp - rules.teleportBaseCost)
    }
  }

  avatarTest("L6 loads, regenerates and persists HP on departure, re-entry and snapshot") { s =>
    for
      _ <- s.delegate(ActorKind.Agent)
      _ <- s.seedHp(40, start.plusSeconds(-100))
      _ <- page(s.server, s.id).use { p =>
        for
          _ <- p.welcome(TabRole.Monitor)
          _ <- s.agent().map(reply => assertEquals(reply.status, 200))
          initial <- p.opening.map(_.status)
          leftAt <- advance(s.server, 60, p)
          _ <- p.gate(List(AgentOffline))
          left <- s.stored
          _ <- advance(s.server, 20, p)
          _ <- s.agent().map(reply => assertEquals(reply.status, 200))
          returned <- p.opening.map(_.status)
          snapshotAt <- advance(s.server, 20, p)
          _ <- s.world.snapshotAll
          snapshot <- s.stored
        yield
          assertEquals(initial.avatar.controller, Controller.Agent(Hp(50)))
          assertEquals(left.hp, 56)
          assertEquals(left.at, leftAt)
          assertEquals(returned.avatar.controller, Controller.Agent(Hp(58)))
          assertEquals(snapshot.hp, 60)
          assertEquals(snapshot.at, snapshotAt)
      }
    yield ()
  }

  avatarTest("L7 Human takeover assigns both roles, keeps the avatar online and writes HP") { s =>
    for
      _ <- s.delegate(ActorKind.Agent)
      _ <- s.seedHp(40, start)
      _ <- onlineMonitor(s).use { (first, initial) =>
        page(s.server, s.id).use { second =>
          for
            secondGate <- second.welcome(TabRole.Monitor)
            _ <- second.nextStatus
            _ <- advance(s.server, 30, first, second)
            human <- s.delegate(ActorKind.Human)
            _ <- (first.roleThenGate(TabRole.Pilot, human), second.roleThenGate(TabRole.Occupied, human)).parTupled
            beforeStep <- s.avatar
            _ <- first.send(ClientFrame.Walk(Facing.E))
            moved <- first.until { case Received(ServerFrame.Status(self), _) if self.avatar.facing == Facing.E => self }
            denied <- s.agent()
            stored <- s.stored
          yield
            assertEquals(secondGate.blockers, List.empty[Blocker])
            assertEquals(human.blockers, List[Blocker](HumanControl))
            assertEquals(beforeStep.avatar, initial.avatar.copy(controller = Controller.Human))
            assertEquals(moved.avatar, beforeStep.avatar.copy(facing = Facing.E))
            denied.error(423, CommandError.Paused(List(HumanControl)))
            assertEquals(stored.hp, 43)
            assertEquals(stored.delegation, "human")
        }
      }
    yield ()
  }

  avatarTest("L8 Monitor tabs cannot step or take over, and only Agent credentials can teleport") { s =>
    openMonitor(s).use { (first, initial) =>
      page(s.server, s.id).use { second =>
        for
          secondGate <- second.welcome(TabRole.Monitor)
          _ <- second.nextStatus
          _ <- List(first, second).traverse_(_.send(ClientFrame.Walk(Facing.E)))
          _ <- List(first, second).traverse_(_.send(ClientFrame.TakeOver))
          afterFrames <- s.avatar
          denied <- s.teleport(west, ActorKind.Human)
          afterDenied <- s.avatar
          // A third page marks completion of the forbidden commands on both sockets before the valid teleport.
          commandFrames <- page(s.server, s.id).use { _ =>
            List(first, second).parTraverse(_.through {
              case Received(ServerFrame.GateChanged(gate), _) => gate.presence.worldPages == 3
              case _ => false
            }).map(_.flatten)
          }
          moved <- s.teleport(east, ActorKind.Agent).map(_.expect[SelfStatus])
          human <- s.delegate(ActorKind.Human)
          firstFrames <- first.roleThenGate(TabRole.Pilot, human)
          secondFrames <- second.roleThenGate(TabRole.Occupied, human)
        yield
          assertEquals(secondGate.blockers, List.empty[Blocker])
          assertEquals(afterFrames, initial)
          denied.error(403, CommandError.Forbidden("delegatedToAgent"))
          assertEquals(afterDenied, initial)
          assertEquals(moved.avatar.tile, east)
          assertEquals(moved.avatar.controller, Controller.Agent(rules.hpMax))
          assertNoStatus(commandFrames)
          assert(!(commandFrames ++ firstFrames ++ secondFrames).exists {
            case Received(_: ServerFrame.Correction, _) | Received(_: ServerFrame.RoleChanged, _) => true
            case _ => false
          }, "Monitor commands emitted a movement or role frame")
      }
    }
  }

  avatarTest("L9 an offline Agent page welcomes a Monitor without Status until an Agent request") { s =>
    s.delegate(ActorKind.Agent) *> page(s.server, s.id).use { p =>
      for
        welcome <- p.welcome(TabRole.Monitor)
        offline <- p.through {
          case Received(ServerFrame.Roster(_), _) => true
          case _ => false
        }
        absent <- s.appearances
        reply <- s.agent()
        entered <- p.opening.map(_.status)
      yield
        assertEquals(welcome.blockers, List[Blocker](AgentOffline))
        assertNoStatus(offline)
        assertEquals(absent, Nil)
        assertEquals(reply.status, 200)
        assertEquals(entered.avatar.controller, Controller.Agent(rules.hpMax))
    }
  }

  avatarTest("L10 closing the last Monitor keeps the Agent for 89 seconds and sweep removes it at 90") { s =>
    for
      original <- openMonitor(s).use { case (_, initial) => IO.pure(initial) }
      grace <- s.gate
      _ <- advance(s.server, 59)
      refresh <- s.agent()
      _ <- advance(s.server, 30)
      at89 <- s.avatar
      allowed <- s.agent()
      _ <- advance(s.server, 1)
      _ <- s.awaitDeparture
      denied <- s.agent()
      absent <- s.appearances
    yield
      assertEquals(grace.presence.worldPages, 0)
      assertEquals(grace.presence.browserGraceUntil, Some(start.plusSeconds(90)))
      assertEquals(grace.blockers, List.empty[Blocker])
      assertEquals(refresh.status, 200)
      assertEquals(at89.avatar, original.avatar)
      assertEquals(allowed.status, 200)
      denied.error(423, CommandError.Paused(List(NoWorldPage)))
      assertEquals(absent, Nil)
  }

  avatarTest("L11 reopening during browser grace sends Welcome then Status without a Gone to the observer") { s =>
    Resource.eval(register(s.server.app)).flatMap(viewer => page(s.server, viewer.id)).use { observer =>
      for
        _ <- observer.welcome(TabRole.Pilot) *> observer.nextStatus
        original <- openMonitor(s).use { (_, initial) =>
          observer.until {
            case Received(ServerFrame.Roster(avatars), _) if avatars.contains(initial.avatar) => initial
          }
        }
        afterClose <- s.avatar
        _ <- advance(s.server, 30, observer)
        inGrace <- s.avatar
        observed <- page(s.server, s.id).use { reopened =>
          for
            welcome <- reopened.welcome(TabRole.Monitor)
            status <- reopened.nextStatus
            moved <- s.teleport(east, ActorKind.Agent).map(_.expect[SelfStatus])
            history <- observer.through {
              case Received(ServerFrame.Roster(avatars), _) => avatars.contains(moved.avatar)
              case _ => false
            }
          yield
            assertEquals(welcome.blockers, List.empty[Blocker])
            assertEquals(welcome.presence.browserGraceUntil, None)
            assertEquals(status.avatar, original.avatar)
            history
        }
      yield
        assertEquals(afterClose.avatar, original.avatar)
        assertEquals(inGrace.avatar, original.avatar)
        assert(!observed.exists(_.frame == ServerFrame.Gone(s.id)))
    }
  }

  test("L12 restart reads persisted delegation and HP but does not resurrect an avatar without Agent activity") {
    for
      clock <- Ref.of[IO, Timestamp](start)
      previous <- runtime(clock).use { first =>
        for
          human <- register(first.app)
          bearer <- pair(first.app, human)
          s = Scenario(first, human, bearer)
          _ <- s.delegate(ActorKind.Agent)
          _ <- s.seedHp(40, start)
          _ <- onlineMonitor(s).use { (p, initial) =>
            for
              _ <- advance(first, 30, p)
              _ <- s.world.snapshotAll
            yield assertEquals(initial.avatar.controller, Controller.Agent(Hp(40)))
          }
          stored <- s.stored
        yield (human, bearer, stored)
      }
      (human, bearer, stored) = previous
      _ <- runtime(clock).use { restarted =>
        val s = Scenario(restarted, human, bearer)
        for
          absent <- s.appearances
          noPage <- s.gate
          _ <- page(restarted, s.id).use { p =>
            for
              welcome <- p.welcome(TabRole.Monitor)
              offline <- p.through {
                case Received(ServerFrame.Roster(_), _) => true
                case _ => false
              }
              stillAbsent <- s.appearances
              _ <- advance(restarted, 10, p)
              reply <- s.agent()
              reentered <- p.opening.map(_.status)
            yield
              assertEquals(welcome.blockers, List[Blocker](AgentOffline))
              assertNoStatus(offline)
              assertEquals(stillAbsent, Nil)
              assertEquals(reply.status, 200)
              assertEquals(reentered.avatar.controller, Controller.Agent(Hp(44)))
              assertEquals(reentered.avatar.tile, stored.tile)
          }
        yield
          assertEquals(stored.hp, 43)
          assertEquals(absent, Nil)
          assertEquals(noPage.presence.delegation, ActorKind.Agent)
          assertEquals(noPage.blockers, List[Blocker](NoWorldPage, AgentOffline))
      }
    yield ()
  }

  avatarTest("L13 twenty concurrent teleports and Human takeover finish in five seconds with no late Agent movement") { s =>
    for
      _ <- s.delegate(ActorKind.Agent)
      _ <- s.seedHp(40, start)
      _ <- onlineMonitor(s).use { (p, _) =>
        val grid = map().grid
        val targets = (for
          y <- 1 until (grid.height - 1)
          x <- 1 until (grid.width - 1)
          tile = Tile(x, y)
          if grid.isWalkable(tile) && tile != east
        yield tile).take(19).toList
        assertEquals(targets.distinct.size, 19)

        for
          _ <- advance(s.server, 30, p)
          startTogether <- CyclicBarrier[IO](21)
          authenticated <- Queue.unbounded[IO, Unit]
          proceed <- Deferred[IO, Unit]
          firstMove <- Deferred[IO, SelfStatus]
          real = s.server.liveAuth
          pausedAuth = new Auth:
            def identify(credentials: Auth.Credentials): IO[Either[CommandError, Actor]] = real.identify(credentials)
            def authenticate(credentials: Auth.Credentials): IO[Either[CommandError, Actor]] =
              real.authenticate(credentials).flatTap {
                case Right(actor) if actor.via == ActorKind.Agent => authenticated.offer(()) *> proceed.get
                case _ => IO.unit
              }
          waitingApp = s.server.appWithAuth(pausedAuth)
          // Hold 19 requests after real gate authorization. They reach WorldApi only after the handoff.
          waiting = targets.parTraverse { target =>
            startTogether.await *> s.teleportWith(waitingApp, target, s.bearer)
          }
          fast = startTogether.await *> s.teleport(east, ActorKind.Agent).map(_.expect[SelfStatus])
            .flatTap(status => firstMove.complete(status).void)
          takeover = startTogether.await *> authenticated.take.replicateA_(targets.size) *> firstMove.get *>
            s.delegate(ActorKind.Human).flatMap(gate => s.avatar.map(gate -> _)).flatTap(_ => proceed.complete(()).void)
          raced <- (waiting, fast, takeover).parTupled.timeout(5.seconds)
          (replies, first, (gate, handoff)) = raced
          finalAvatar <- s.avatar
          after <- s.teleport(west, ActorKind.Agent)
          unchanged <- s.avatar
          persisted <- s.stored
        yield
          assertEquals(first.avatar.tile, east)
          assertEquals(gate.blockers, List[Blocker](HumanControl))
          assertEquals(handoff, first.copy(avatar = first.avatar.copy(controller = Controller.Human)))
          replies.foreach(_.error(423, CommandError.Paused(List(HumanControl))))
          after.error(423, CommandError.Paused(List(HumanControl)))
          assertEquals(finalAvatar, handoff)
          assertEquals(unchanged, handoff)
          assertEquals(persisted.hp, 43)
          assertEquals(persisted.delegation, "human")
      }
    yield ()
  }

  avatarTest("L14 fifty gate cycles interleave HTTP requests, delegation changes and timeout sweeps") { s =>
    s.delegate(ActorKind.Agent) *> page(s.server, s.id).use { p =>
      val check = for
        welcome <- p.welcome(TabRole.Monitor)
        _ = assertEquals(welcome.blockers, List[Blocker](AgentOffline))
        _ <- (1 to 50).toList.traverse_ { cycle =>
          val target = if cycle % 2 == 0 then east else west
          for
            simultaneous <- CyclicBarrier[IO](3)
            concurrent <- (
              simultaneous.await *> s.delegate(ActorKind.Human) *> s.delegate(ActorKind.Agent),
              simultaneous.await *> s.agent(),
              simultaneous.await *> s.agent("agent/gate")
            ).parTupled
            (_, poll, probe) = concurrent
            _ = poll.status match
              case 200 => ()
              case _ => poll.error(423, CommandError.Paused(List(HumanControl)))
            _ = probe.expect[AgentGate]
            opened <- s.teleport(target, ActorKind.Agent).map(_.expect[SelfStatus])
            openGate <- s.gate
            online <- s.appearances
            _ <- advance(s.server, 61, p)
            _ <- s.awaitDeparture
            closedGate <- s.gate
            stored <- s.stored
            rows <- s.countRows
          yield
            assertEquals(openGate.blockers, List.empty[Blocker], s"cycle $cycle")
            assertEquals(opened.avatar.tile, target)
            assertEquals(online, List(opened.avatar), s"cycle $cycle")
            assertEquals(closedGate.presence.delegation, ActorKind.Agent)
            assertEquals(closedGate.blockers, List[Blocker](AgentOffline), s"cycle $cycle")
            assertEquals(stored.tile, target, s"cycle $cycle")
            assertEquals(rows, 1L, s"cycle $cycle")
        }
        finalGate <- s.gate
        finalOnline <- s.appearances
        finalStored <- s.stored
      yield
        assertEquals(finalGate.presence.delegation, ActorKind.Agent)
        assertEquals(finalOnline.nonEmpty, finalGate.blockers.isEmpty)
        assertEquals(finalStored.tile, east)
      check.timeout(85.seconds)
    }
  }

  avatarTest("L16 a Human cookie sends in an existing direct chat while Monitor and spends one avatar MP") { s =>
    openMonitor(s).use { (_, initial) =>
      Resource.eval(register(s.server.app)).flatMap(peer => page(s.server, peer.id).map(peer -> _)).use { (peer, p) =>
        for
          _ <- p.welcome(TabRole.Pilot) *> p.nextStatus
          invite <- request(s.server.app, "social/friend/acquaint", Method.POST,
            Some(AcquaintRequest(s.id, IdempotencyKey(UUID.randomUUID())).asJson), Some(peer.cookie))
          _ = invite.expect[Invitation]
          accepted <- request(s.server.app, "social/friend/respond", Method.POST,
            Some(RespondRequest(peer.id, InvitationSubject.Acquaint, accept = true).asJson), Some(s.human.cookie))
          conversation = accepted.expect[Relations].friends.find(_.other == peer.id)
            .getOrElse(fail("expected existing direct conversation")).conversation
          before <- s.avatar
          body = MessageBody.parse("hello from Monitor").fold(reason => fail(reason), identity)
          send <- request(s.server.app, "chat/send", Method.POST,
            Some(SendRequest(conversation, body, IdempotencyKey(UUID.randomUUID())).asJson), Some(s.human.cookie))
          after <- s.avatar
        yield
          val message = send.expect[Message]
          assertEquals(message.conversation, conversation)
          assertEquals(message.author, Author.Player(s.id, ActorKind.Human))
          assertEquals(before.avatar, initial.avatar)
          assertEquals(after.avatar, before.avatar)
          assertEquals(after.mp, before.mp - Mp(1))
      }
    }
  }


  private def rosterCycles(page: Page): IO[List[Received]] =
    page.through(_.frame.isInstanceOf[ServerFrame.Roster]).replicateA(3).map(_.flatten)

  private def statuses(frames: List[Received]): List[SelfStatus] =
    frames.collect { case Received(ServerFrame.Status(self), _) => self }

  avatarTest("B1 each Monitor gets one Status per movement or controller change, with no quiet duplicates") { s =>
    for
      _ <- s.delegate(ActorKind.Agent)
      _ <- s.seedHp(40, start)
      _ <- onlineMonitor(s).use { (first, initial) =>
        page(s.server, s.id).use { second =>
          val monitors = List(first, second)
          val quiet = monitors.parTraverse_(p => rosterCycles(p).map(assertNoStatus))
          def expectUpdate(expected: SelfStatus): IO[Unit] =
            monitors.parTraverse_ { p =>
              for
                changed <- p.through {
                  case Received(ServerFrame.Status(self), _) => self == expected
                  case _ => false
                }
                unchanged <- rosterCycles(p)
              yield assertEquals(statuses(changed ++ unchanged), List(expected))
            }
          val tick = s.server.clock.update(at => Timestamp.fromInstant(at.instant.plusMillis(200))) *>
            s.world.advance *> s.avatar

          for
            welcome <- second.welcome(TabRole.Monitor)
            joined <- second.nextStatus
            _ <- quiet
            move <- request(s.server.app, "world/move-to", Method.POST, Some(MoveToRequest(east).asJson), Some(s.bearer))
            _ = assertEquals(move.expect[MoveTicket].steps, 1)
            halfway <- tick
            _ <- expectUpdate(halfway)
            arrived <- tick
            _ <- expectUpdate(arrived)
            _ <- advance(s.server, 10, first, second)
            regenerated <- s.avatar
            _ <- expectUpdate(regenerated)
            spent <- s.world.spend(s.id, Mp(7))
            _ = assert(spent.exists(_.mp.value < regenerated.mp.value))
            _ <- quiet
            _ <- advance(s.server, 60, first, second)
            _ <- monitors.parTraverse_(_.gate(List(AgentOffline)))
            _ <- quiet
            reply <- s.agent()
            entrances <- monitors.parTraverse(_.opening.map(_.status))
            _ <- quiet
          yield
            assertEquals(welcome.blockers, List.empty[Blocker])
            assertEquals(joined, initial)
            assertEquals(halfway.avatar.tile, initial.avatar.tile)
            assertEquals(arrived.avatar.tile, east)
            assertEquals(arrived.avatar.controller, Controller.Agent(Hp(40)))
            assertEquals(regenerated.avatar.tile, arrived.avatar.tile)
            assertEquals(regenerated.avatar.controller, Controller.Agent(Hp(41)))
            assertEquals(reply.status, 200)
            assertEquals(entrances.map(_.avatar.tile), List.fill(2)(east))
        }
      }
    yield ()
  }

  avatarTest("B2 after Human delegation restores Pilot and Occupied, only the Pilot Step gets Status") { s =>
    openMonitor(s).use { (first, initial) =>
      page(s.server, s.id).use { second =>
        def quiet(page: Page): IO[Unit] = rosterCycles(page).map(assertNoStatus)
        for
          _ <- second.welcome(TabRole.Monitor) *> second.nextStatus
          human <- s.delegate(ActorKind.Human)
          _ <- (first.roleThenGate(TabRole.Pilot, human), second.roleThenGate(TabRole.Occupied, human)).parTupled
          moved <- s.world.walk(s.id, Facing.E)
          _ <- first.until { case Received(ServerFrame.Status(self), _) if self.avatar.facing == Facing.E => self }
          _ <- quiet(second)
          _ <- first.send(ClientFrame.Walk(Facing.W))
          preceding <- first.through(_.frame.isInstanceOf[ServerFrame.Status])
          after <- s.avatar
          following <- rosterCycles(first)
          _ <- quiet(second)
        yield
          assertEquals(human.blockers, List[Blocker](HumanControl))
          moved match
            case Right(WalkResult.Accepted(self)) => assertEquals(self.avatar.tile, initial.avatar.tile)
            case other => fail(s"expected a world-side move, got $other")
          assertEquals(statuses(preceding ++ following), List(after))
          assertEquals(after.avatar.tile, initial.avatar.tile)
          assertEquals(after.avatar.controller, Controller.Human)
      }
    }
  }
