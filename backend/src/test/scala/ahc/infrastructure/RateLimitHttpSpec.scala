package ahc.infrastructure

import ahc.Main
import ahc.services.agent.api.AgentApi
import ahc.services.agent.objects.Observation
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, ActorKind, PairRequest, RegisterRequest}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Email, Handle, PairingCode, Password}
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{EventBus, Gateway, GatewayTiming}
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.{AcquaintRequest, InvitationSubject, RespondRequest}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.{AvatarView, GameRules, LoadedMap, MapMeta, Terrain, Tile, WalkGrid}
import ahc.shared.{Blocker, CommandError}
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{CyclicBarrier, Queue}
import cats.syntax.all.*
import com.comcast.ip4s.{IpAddress, SocketAddress}
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import fs2.Stream
import io.circe.{Decoder, Json}
import io.circe.parser.{decode, parse}
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, Response, Status, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.sql.{DriverManager, Statement}
import java.time.Instant
import java.util.UUID
import scala.concurrent.duration.*
import scala.util.Using

class RateLimitHttpSpec extends CatsEffectSuite:
  private val start = Instant.parse("2026-01-01T00:00:00Z")
  private val rules = GameRules.default
  private val publicOrigin = "http://localhost:5173"
  private val me = "/api/v1/identity/me"
  private val pairPath = "/api/v1/identity/agent/pair"
  private val timing = GatewayTiming.from(rules).copy(ping = 5.minutes, timeout = 5.minutes,
    roster = 5.minutes, sweep = 5.minutes)
  private val grid = WalkGrid.from(64, 64, Vector.fill(64 * 64)(Terrain.Plaza)).fold(fail(_), identity)
  private val map = LoadedMap(MapMeta("rate-test", 64, 64, 16, Tile(20, 20), "rate fixture"), grid)

  private val database = ResourceSuiteLocalFixture("rate limit database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_rate_" + UUID.randomUUID().toString.replace("-", "")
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

  private def atMillis(millis: Long): Timestamp = Timestamp.fromInstant(start.plusMillis(millis))
  private def header(name: String, value: String): Header.Raw = Header.Raw(CIString(name), value)
  private def address(value: String): SocketAddress[IpAddress] =
    SocketAddress.fromStringIp(value).getOrElse(fail("invalid fixture socket"))
  private val server = address("127.0.0.1:8080")
  private val peer = address("192.0.2.20:3000")
  private val upgradeMarker = header("X-AHC-Test-Upgrade", "accepted")

  private def command[A](reply: Either[CommandError, A]): A =
    reply.fold(_ => fail("fixture command failed"), identity)

  private case class Human(actor: Actor, cookie: Header.Raw):
    override def toString: String = s"Human($id)"
    def id: AccountId = actor.account.id

  private case class Agent(human: Human, authorization: Header.Raw):
    override def toString: String = s"Agent($id)"
    def id: AccountId = human.id

  private case class Reply(status: Int, body: String, upgradeHandlerReached: Boolean):
    override def toString: String = s"HTTP $status"

    def decoded[A: Decoder]: A =
      decode[A](body).fold(_ => fail(s"unexpected body for HTTP $status"), identity)

    def error(code: Int, expected: CommandError): Unit =
      assertEquals(status, code)
      assert(decoded[CommandError] == expected, "unexpected command error")

    def limited(retryMs: Long): Unit =
      error(429, CommandError.RateLimited(retryMs))
      val expected = Json.obj("kind" -> Json.fromString("RateLimited"), "retryAfterMs" -> Json.fromLong(retryMs))
      assert(parse(body).contains(expected), "unexpected RateLimited JSON")

    def invalidBody(): Unit =
      assertEquals(status, 400)
      decoded[CommandError] match
        case CommandError.Invalid(field, _) => assertEquals(field, "body")
        case _ => fail("expected a body decode error")

  private case class Runtime(rateClock: Ref[IO, Timestamp], domainClock: Ref[IO, Timestamp],
      limiter: RateLimiter, world: WorldApi, gateway: Gateway, identityApi: IdentityApi,
      social: SocialApi, app: HttpApp[IO]):

    def user(handle: String): IO[Human] =
      val email = Email.parse(s"$handle@example.invalid").fold(fail(_), identity)
      val name = Handle.parse(handle).fold(fail(_), identity)
      for
        password <- IO(UUID.randomUUID().toString).map(raw => Password.parse(raw).fold(_ => fail("invalid fixture password"), identity))
        registered <- identityApi.register(RegisterRequest(email, password, name)).map(command)
        (session, actor) = registered
      yield Human(actor, header("Cookie", s"${Auth.sessionCookie}=${session.value}"))

    def pair(human: Human): IO[Agent] =
      for
        issued <- identityApi.issuePairingCode(human.actor)
        paired <- identityApi.pair(PairRequest(issued.code)).map(command)
      yield Agent(human, header("Authorization", s"Bearer ${paired.token.value}"))

    def active(handle: String): Resource[IO, Agent] =
      for
        agent <- Resource.eval(user(handle).flatMap(pair))
        _ <- gateway.session(agent.id)
        _ <- Resource.eval(gateway.setDelegation(agent.id, ActorKind.Agent))
        gate <- Resource.eval(gateway.agentSeen(agent.id))
        _ <- Resource.eval(IO(assertEquals(gate.blockers, List.empty[Blocker])))
      yield agent

    def request(path: String, method: Method = Method.GET, body: Option[String] = None,
        headers: List[Header.Raw] = Nil, remote: Option[SocketAddress[IpAddress]] = None, csrf: Boolean = true): IO[Reply] =
      val base = Request[IO](method, Uri.unsafeFromString(path))
      val connected = remote.fold(base) { socket =>
        base.withAttribute(Request.Keys.ConnectionInfo, Request.Connection(server, socket, false))
      }
      val entity = body.fold(connected)(data => connected.withEntity(data).putHeaders(header("Content-Type", "application/json")))
      val authenticated = headers.foldLeft(entity)((req, value) => req.putHeaders(value))
      val req = if method == Method.POST && csrf then authenticated.putHeaders(header("X-AHC-CSRF", "1")) else authenticated
      app.run(req).flatMap(response => response.as[String].map { raw =>
        val upgradeHandlerReached = response.headers.get(upgradeMarker.name).exists(_.head.value == upgradeMarker.value)
        Reply(response.status.code, raw, upgradeHandlerReached)
      })

    def agentRequest(agent: Agent, path: String, method: Method = Method.GET): IO[Reply] =
      request(path, method, headers = List(agent.authorization))

    def malformed(path: String, csrf: Boolean = true, remote: Option[SocketAddress[IpAddress]] = None): IO[Reply] =
      request(path, Method.POST, body = Some("{"), remote = remote, csrf = csrf)

  private def observed(world: WorldApi, clock: IO[Timestamp], polls: Queue[IO, Timestamp]): WorldApi = new WorldApi:
    export world.{info, enter, leave, walk, visible, takeCorrection, teleport, selfStatus, snapshotAll, spend, delegation, setDelegation,
      agentSeen, agentLastSeen, moveTo, advance, encounters}
    def avatars: IO[List[AvatarView]] = world.avatars.flatTap(_ => clock.flatMap(polls.offer))

  private def runtime(polls: Option[Queue[IO, Timestamp]] = None): Resource[IO, Runtime] =
    for
      rateClock <- Resource.eval(Ref.of[IO, Timestamp](atMillis(0)))
      domainClock <- Resource.eval(Ref.of[IO, Timestamp](atMillis(0)))
      limiter <- Resource.eval(RateLimiter.live(RateLimits.default, rateClock.get))
      world <- Resource.eval(WorldApi.live(map, database(), domainClock.get))
      bus <- EventBus.live
      gateway <- Gateway.live(world, timing, domainClock.get, bus)
      services <- Resource.eval(Main.chatAndSocial(database(), world, bus))
      (chat, social) = services
      identityApi = IdentityApi.live(database())
      profile = ProfileApi.live(database())
      agentWorld = polls.fold(world)(queue => observed(world, rateClock.get, queue))
      agent <- Resource.eval(AgentApi.live(map, agentWorld, social, chat, profile, gateway, bus))
      // Calling build returns the builder's fallback response in the in-process HTTP app.
      upgradeResponse = Response[IO](Status.Ok).putHeaders(upgradeMarker)
      builder <- Resource.eval(WebSocketBuilder2[IO].map(_.withOnNonWebSocketRequest(IO.pure(upgradeResponse))))
      app = ApiRouter.httpApp(Auth.live(identityApi, gateway, limiter), identityApi, profile, world, gateway, chat,
        social, agent, cookieSecure = false, publicOrigin = publicOrigin, limiter = limiter)(builder)
    yield Runtime(rateClock, domainClock, limiter, world, gateway, identityApi, social, app)

  private def scenario(name: String)(run: Runtime => IO[Unit]): Unit =
    test(name) { runtime().use(run) }

  scenario("R10 ten barrier-released Agent me requests get five 200s and five RateLimited JSON responses") { r =>
    r.active("rate_open").use { agent =>
      for
        barrier <- CyclicBarrier[IO](10)
        replies <- List.fill(10)(barrier.await *> r.agentRequest(agent, me)).parSequence
      yield
        assertEquals(replies.map(_.status).sorted, List.fill(5)(200) ++ List.fill(5)(429))
        replies.filter(_.status == 429).foreach(_.limited(1000))
    }
  }

  scenario("R11 a closed gate returns five 423s then five 429s and all ten requests refresh seen") { r =>
    for
      agent <- r.user("rate_closed").flatMap(r.pair)
      before <- r.world.agentLastSeen(agent.id)
      replies <- (1 to 10).toList.traverse { index =>
        // Change only the presence clock so every write is distinguishable within one rate-limit instant.
        val instant = atMillis(index.toLong)
        for
          _ <- r.domainClock.set(instant)
          reply <- r.agentRequest(agent, "/api/v1/profile/directory")
          seen <- r.world.agentLastSeen(agent.id)
        yield
          assertEquals(seen, Some(instant), s"request $index did not refresh Agent activity")
          reply
      }
    yield
      assertEquals(before, None)
      replies.take(5).foreach(_.error(423, CommandError.Paused(List(Blocker.NoWorldPage, Blocker.HumanControl))))
      replies.drop(5).foreach(_.limited(1000))
  }

  scenario("R12 a Human-only endpoint returns five humanOnly errors before the Agent bucket rejects") { r =>
    for
      agent <- r.user("rate_human_only").flatMap(r.pair)
      replies <- List.fill(6)(r.agentRequest(agent, "/api/v1/identity/pairing-code", Method.POST)).sequence
    yield
      replies.take(5).foreach(_.error(403, CommandError.Forbidden("humanOnly")))
      replies.last.limited(1000)
  }

  scenario("R13 thirty missing, invalid or revoked credentials return 401 without a bucket or seen write") { r =>
    for
      agent <- r.user("rate_invalid").flatMap(r.pair)
      _ <- r.identityApi.revokeAgent(agent.human.actor)
      countBefore <- r.limiter.size
      seenBefore <- r.world.agentLastSeen(agent.id)
      credentials = List(Nil, List(header("Cookie", s"${Auth.sessionCookie}=invalid-test-session")), List(agent.authorization))
      replies <- List.fill(10)(credentials).flatten.traverse(headers => r.request(me, headers = headers))
      countAfter <- r.limiter.size
      seenAfter <- r.world.agentLastSeen(agent.id)
    yield
      assertEquals(replies.size, 30)
      replies.foreach(_.error(401, CommandError.Unauthenticated))
      assertEquals(countBefore, 0)
      assertEquals(countAfter, countBefore)
      assertEquals(seenBefore, None)
      assertEquals(seenAfter, seenBefore)
  }

  scenario("R14 pairing attempts share one socket-host bucket despite source ports and forwarded headers") { r =>
    // The isolated fixture has no outstanding codes. Use the same never-issued value throughout.
    val code = PairingCode.parse("AAAAAAAA").fold(_ => fail("invalid fixture code shape"), identity)
    val body = Some(PairRequest(code).asJson.noSpaces)
    val forwarded = List(header("X-Forwarded-For", "198.51.100.30"),
      header("Forwarded", "for=198.51.100.31"), header("X-Real-IP", "198.51.100.32"))
    for
      replies <- (3000 until 3011).toList.traverse { port =>
        val headers = if port < 3005 then Nil else forwarded
        r.request(pairPath, Method.POST, body, headers, Some(address(s"192.0.2.20:$port")))
      }
      other <- r.request(pairPath, Method.POST, body, forwarded, Some(address("192.0.2.21:3000")))
    yield
      replies.take(10).foreach(_.error(404, CommandError.NotFound("pairingCode")))
      replies.last.limited(6000)
      other.error(404, CommandError.NotFound("pairingCode"))
  }

  scenario("R15 register, login and pair share the unknown peer bucket before CSRF and body decoding") { r =>
    val register = "/api/v1/identity/register"
    val login = "/api/v1/identity/login"
    for
      registrations <- List(false, true, true, true).traverse(csrf => r.malformed(register, csrf))
      logins <- List(false, true, true, true).traverse(csrf => r.malformed(login, csrf))
      pairs <- List.fill(4)(r.malformed(pairPath)).sequence
      exhausted <- List(register, login, pairPath).traverse(path => r.malformed(path, csrf = false))
      buckets <- r.limiter.size
    yield
      List(registrations, logins).foreach { replies =>
        replies.head.error(403, CommandError.Forbidden("csrf"))
        replies.tail.foreach(_.invalidBody())
      }
      pairs.take(2).foreach(_.invalidBody())
      (pairs.drop(2) ++ exhausted).foreach(_.limited(6000))
      assertEquals(buckets, 1)
  }

  scenario("R16 world info, tools and WebSocket upgrades remain available after the peer bucket is exhausted") { r =>
    for
      human <- r.user("rate_ws")
      _ <- List.fill(10)(r.malformed("/api/v1/identity/login", remote = Some(peer))).sequence
      denied <- r.malformed("/api/v1/identity/login", remote = Some(peer))
      public <- List.fill(50)(List("/api/v1/world/info", "/api/v1/agent/tools")).flatten
        .traverse(path => r.request(path, remote = Some(peer)))
      upgrade = List(human.cookie, header("Origin", publicOrigin), header("Connection", "Upgrade"),
        header("Upgrade", "websocket"), header("Sec-WebSocket-Version", "13"),
        header("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ=="))
      upgrades <- List.fill(50)(r.request("/ws", headers = upgrade, remote = Some(peer))).sequence
      buckets <- r.limiter.size
    yield
      denied.limited(6000)
      public.foreach(reply => assertEquals(reply.status, 200))
      upgrades.foreach { reply =>
        assertEquals(reply.status, 200)
        assert(reply.upgradeHandlerReached, "request did not reach the upgrade handler")
      }
      assertEquals(buckets, 1)
  }

  private def invitation(r: Runtime, from: Human, to: AccountId) =
    r.social.acquaint(from.actor, AcquaintRequest(to, IdempotencyKey(UUID.randomUUID()))).map(command)

  test("R17 a real observe waiting across polling ticks consumes one Agent token and wakes on an invitation") {
    Queue.unbounded[IO, Timestamp].flatMap { polls =>
      (for
        r <- runtime(Some(polls))
        agent <- r.active("rate_observer")
        sender <- Resource.eval(r.user("rate_observe_sender"))
        _ <- r.gateway.session(sender.id)
      yield (r, agent, sender)).use { (r, agent, sender) =>
        for
          finished <- Deferred[IO, Either[Throwable, Reply]]
          observe = r.agentRequest(agent, "/api/v1/agent/observe?wait=25")
          _ <- Resource.make(observe.attempt.flatMap(finished.complete).void.start)(_.cancel).use { _ =>
            val later = atMillis(400)
            for
              _ <- polls.take.timeout(10.seconds)
              _ <- r.domainClock.set(later)
              _ <- r.rateClock.set(later)
              _ <- Stream.fromQueueUnterminated(polls).filter(_ == later).take(2).compile.drain.timeout(10.seconds)
              pending <- finished.tryGet
              other <- List.fill(5)(r.agentRequest(agent, me)).sequence
              stillPending <- finished.tryGet
              sent <- invitation(r, sender, agent.id)
              result <- finished.get.timeout(10.seconds).flatMap(IO.fromEither)
              after <- r.agentRequest(agent, me)
            yield
              assert(pending.isEmpty, "observe completed before the concurrent requests")
              assert(stillPending.isEmpty, "observe completed before the invitation")
              assertEquals(other.take(4).map(_.status), List.fill(4)(200))
              other.last.limited(600)
              assertEquals(result.status, 200)
              assert(result.decoded[Observation].invitations.contains(sent))
              after.limited(600)
          }
        yield ()
      }
    }
  }

  private def cardAccounts: IO[List[AccountId]] =
    (1 to 15).toList.traverse { index =>
      val id = new UUID(0L, index.toLong)
      val handle = s"rate_card_$index"
      val email = s"$handle@example.invalid"
      sql"""INSERT INTO accounts (id, email, handle, password_hash, created_at)
            VALUES ($id, $email, $handle, 'unused', now())""".update.run.as(AccountId(id))
    }.transact(database())

  private def friendConversation(r: Runtime, human: Human, other: Human): IO[ConversationId] =
    for
      _ <- invitation(r, other, human.id)
      relations <- r.social.respond(human.actor, RespondRequest(other.id, InvitationSubject.Acquaint, true)).map(command)
    yield relations.friends.find(_.other == other.id).getOrElse(fail("fixture friendship missing")).conversation

  scenario("R18 a Human first load and 60 seconds of browser polling all get 200") { r =>
    (for
      human <- Resource.eval(r.user("rate_browser"))
      other <- Resource.eval(r.user("rate_browser_friend"))
      _ <- r.gateway.session(human.id)
      _ <- r.gateway.session(other.id)
    yield (human, other)).use { (human, other) =>
      for
        room <- friendConversation(r, human, other)
        cards <- cardAccounts
        initial = me :: cards.map(id => s"/api/v1/profile/card/${id.value}")
        fiveSeconds = List("/api/v1/social/relations", "/api/v1/chat/inbox")
        threeSeconds = List("/api/v1/social/circle/nearby", s"/api/v1/chat/history?conversation=${room.value}")
        replies <- (0 to 60).toList.traverse { seconds =>
          val now = atMillis(seconds * 1000L)
          val paths = (if seconds == 0 then initial else Nil) ++
            (if seconds % 5 == 0 then fiveSeconds else Nil) ++
            (if seconds % 3 == 0 then threeSeconds else Nil)
          (r.rateClock.set(now) *> r.domainClock.set(now)) *>
            paths.parTraverse(path => r.request(path, headers = List(human.cookie)).map(path -> _))
        }
      yield
        assertEquals(replies.flatten.size, 84)
        replies.flatten.foreach { (path, reply) => assertEquals(reply.status, 200, path) }
    }
  }
