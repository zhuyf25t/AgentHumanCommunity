package ahc.services.agent

import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.agent.api.AgentApi
import ahc.services.agent.objects.{Observation, ViewGrid}
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.{InboxEntry, Message, ReadRequest, SendRequest}
import ahc.services.chat.objects.ChatTypes.{ConversationId, MessageBody}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, AgentCredential, PairingCodeIssued, PairRequest, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Email, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.objects.{CardFace, DirectoryPage, PlayerCard, Sprite}
import ahc.services.profile.objects.ProfileTypes.{CardBio, DisplayName}
import ahc.services.realtime.api.{EventBus, Gateway, GatewayTiming}
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.ChannelName
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.services.world.objects.WorldTypes.EncounterSeq
import ahc.shared.{Blocker, CommandError}
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{Deferred, FiberIO, IO, Ref, Resource}
import cats.effect.std.{CyclicBarrier, Queue}
import cats.effect.testkit.TestControl
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.{Decoder, Json}
import io.circe.parser.decode
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.sql.{DriverManager, Statement}
import java.time.ZoneOffset
import java.util.UUID
import scala.concurrent.duration.*
import scala.util.Using

class AgentSpec extends CatsEffectSuite:
  private val rules = GameRules.default
  private val origin = Tile(20, 20)
  private val near = Tile(22, 20)
  private val far = Tile(50, 50)
  private val edge = Tile(origin.x, origin.y + rules.viewHalfHeight)
  private val justOutside = Pos(edge.center.x, edge.center.y + 0.005)
  private val justInside = Pos(edge.center.x, edge.center.y - 0.005)
  private val grid = WalkGrid.from(64, 64, Vector.fill(64 * 64)(Terrain.Plaza)).fold(fail(_), identity)
  private val map = LoadedMap(MapMeta("observe-test", 64, 64, 16, origin, "observe fixture"), grid)
  private val timing = GatewayTiming.from(rules).copy(ping = 5.minutes, timeout = 5.minutes,
    roster = 5.minutes, sweep = 100.millis)

  private val database = ResourceSuiteLocalFixture("observe database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_observe_" + UUID.randomUUID().toString.replace("-", "")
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
        // DriverManager uses IO.blocking for JDBC rather than an external connection-pool executor.
        Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
          db.user, db.password, None)
      }
    }
  })
  override def munitFixtures = List(database)

  private def ok[A](value: Either[CommandError, A]): A =
    value.fold(error => fail(s"unexpected command error $error"), identity)

  private def key: IdempotencyKey = IdempotencyKey(UUID.randomUUID())

  private case class Reply(status: Int, raw: String):
    override def toString: String = s"HTTP $status"
    private def decoded[A: Decoder]: A = decode[A](raw).fold(_ => fail(s"unexpected body for HTTP $status"), identity)
    def expect[A: Decoder]: A =
      assertEquals(status, 200)
      decoded[A]
    def error(code: Int, expected: CommandError): Unit =
      assertEquals(status, code)
      assertEquals(decoded[CommandError], expected)
    def invalid(field: String): Unit =
      assertEquals(status, 400)
      decoded[CommandError] match
        case CommandError.Invalid(actual, _) => assertEquals(actual, field)
        case other => fail(s"expected Invalid($field), got $other")

  private case class Human(actor: Actor, cookie: Header.Raw):
    def id: AccountId = actor.account.id
    override def toString: String = s"Human($id)"

  private case class Agent(human: Human, bearer: Header.Raw):
    def id: AccountId = human.id
    def actor: Actor = human.actor.copy(via = ActorKind.Agent)
    override def toString: String = s"Agent($id)"

  private case class Probes(baseline: Ref[IO, Map[AccountId, IO[Unit]]], nextCardFailure: Ref[IO, Option[Throwable]]):
    def onBaseline(account: AccountId)(hook: IO[Unit]): IO[Unit] =
      baseline.update(_.updated(account, hook))

    def watchBaseline(account: AccountId): IO[Deferred[IO, Unit]] =
      Deferred[IO, Unit].flatTap(ready => onBaseline(account)(ready.complete(()).void))

    // Only the Agent API gets this facade. Its first non-acknowledging encounter read has
    // taken the real baseline. The hook runs before that read returns to the Agent API.
    def observing(world: WorldApi): WorldApi = new WorldApi:
      def info: IO[WorldInfo] = world.info
      def enter(account: AccountId): IO[SelfStatus] = world.enter(account)
      def leave(account: AccountId): IO[Unit] = world.leave(account)
      def step(account: AccountId, to: Pos): IO[Either[CommandError, StepResult]] = world.step(account, to)
      def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] = world.teleport(actor, target)
      def selfStatus(account: AccountId): IO[Option[SelfStatus]] = world.selfStatus(account)
      def snapshotAll: IO[Unit] = world.snapshotAll
      def avatars: IO[List[AvatarView]] = world.avatars
      def spend(account: AccountId, cost: Mp): IO[Either[CommandError, SelfStatus]] = world.spend(account, cost)
      def delegation(account: AccountId): IO[ActorKind] = world.delegation(account)
      def setDelegation(account: AccountId, delegation: ActorKind): IO[Unit] = world.setDelegation(account, delegation)
      def agentSeen(account: AccountId): IO[Unit] = world.agentSeen(account)
      def agentLastSeen(account: AccountId): IO[Option[Timestamp]] = world.agentLastSeen(account)
      def moveTo(actor: Actor, target: Tile): IO[Either[CommandError, MoveTicket]] = world.moveTo(actor, target)
      def advance: IO[Unit] = world.advance
      def encounters(account: AccountId, ack: Option[EncounterSeq]): IO[List[Encounter]] =
        world.encounters(account, ack).flatTap { _ =>
          baseline.modify(hooks => (hooks - account, hooks.get(account))).flatMap(_.sequence_).whenA(ack.isEmpty)
        }

    def profiling(profile: ProfileApi): ProfileApi = new ProfileApi:
      def cardOf(account: AccountId): IO[Either[CommandError, PlayerCard]] =
        nextCardFailure.getAndSet(None).flatMap {
          case Some(error) => IO.raiseError(error)
          case None => profile.cardOf(account)
        }
      def putCard(actor: Actor, face: CardFace): IO[Either[CommandError, PlayerCard]] = profile.putCard(actor, face)
      def directory(after: Option[Handle]): IO[DirectoryPage] = profile.directory(after)

  private case class Pending(fiber: FiberIO[Unit], startedAt: FiniteDuration,
      result: Deferred[IO, Either[Throwable, (FiniteDuration, Reply)]]):
    def finish: IO[(FiniteDuration, Reply)] =
      result.get.flatMap(IO.fromEither).map { (at, reply) => (at - startedAt, reply) }
    def stillWaiting: IO[Unit] = result.tryGet.map(value => assert(value.isEmpty, "observe returned early"))

  private case class Runtime(world: WorldApi, gateway: Gateway, chat: ChatApi, social: SocialApi,
      profile: ProfileApi, probes: Probes, app: HttpApp[IO]):
    def user(tile: Tile = origin): IO[Human] =
      for
        id <- IO(UUID.randomUUID())
        name = "obs_" + id.toString.replace("-", "").take(12)
        email = Email.parse(s"$name@example.invalid").fold(fail(_), identity)
        handle = Handle.parse(name).fold(fail(_), identity)
        secret <- SessionSecret.generate
        at <- Timestamp.now.map(_.instant.atOffset(ZoneOffset.UTC))
        _ <- (sql"""INSERT INTO accounts (id,email,handle,password_hash,created_at)
                    VALUES ($id,${email.value},$name,'unused',$at)""".update.run *>
              sql"""INSERT INTO avatars (account_id,tile_x,tile_y,delegation,mp,hp,vitals_at)
                    VALUES ($id,${tile.x},${tile.y},'human',${rules.mpMax.value},${rules.hpMax.value},$at)""".update.run *>
              sql"""INSERT INTO human_sessions (token_hash,account_id,expires_at)
                    VALUES (${SessionSecret.digest(secret)},$id,now() + interval '1 day')""".update.run).transact(database())
      yield Human(Actor(Account(AccountId(id), email, handle), ActorKind.Human),
        Header.Raw(CIString("Cookie"), s"${Auth.sessionCookie}=${secret.value}"))

    def player(tile: Tile): IO[Human] = user(tile).flatTap(human => world.enter(human.id))

    def request(path: String, credentials: Header.Raw, method: Method = Method.GET,
        body: Option[Json] = None): IO[Reply] =
      val base = Request[IO](method, Uri.unsafeFromString(s"/api/v1/$path")).putHeaders(credentials)
      val entity = body.fold(base)(json => base.withEntity(json.noSpaces)
        .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
      val req = if method == Method.POST then entity.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1")) else entity
      app.run(req).flatMap(response => response.as[String].map(Reply(response.status.code, _)))

    def delegate(human: Human, kind: ActorKind): IO[AgentGate] =
      request("world/delegation", human.cookie, Method.POST, Some(DelegationRequest(kind).asJson)).map(_.expect[AgentGate])

    def pair(human: Human): IO[Agent] =
      for
        code <- request("identity/pairing-code", human.cookie, Method.POST).map(_.expect[PairingCodeIssued])
        credential <- request("identity/agent/pair", human.cookie, Method.POST, Some(PairRequest(code.code).asJson))
          .map(_.expect[AgentCredential])
      yield Agent(human, Header.Raw(CIString("Authorization"), "Bearer " + credential.token.value))

    def gate(agent: Agent): IO[AgentGate] = request("agent/gate", agent.bearer).map(_.expect[AgentGate])

    def open(agent: Agent): IO[Unit] =
      delegate(agent.human, ActorKind.Agent) *> gate(agent).map(g => assertEquals(g.blockers, Nil))

    def page(agent: Agent): Resource[IO, Unit] = gateway.session(agent.id).void

    def active(tile: Tile = origin): Resource[IO, Agent] =
      for
        agent <- Resource.eval(user(tile).flatMap(pair))
        _ <- page(agent)
        _ <- Resource.eval(open(agent))
      yield agent

    def observe(agent: Agent, query: String = ""): IO[Reply] = request("agent/observe" + query, agent.bearer)
    def snapshot(agent: Agent, query: String = ""): IO[Observation] = observe(agent, query).map(_.expect[Observation])

    def pending(agent: Agent, query: String = "?wait=25"): Resource[IO, Pending] =
      for
        ready <- Resource.eval(probes.watchBaseline(agent.id))
        result <- Resource.eval(Deferred[IO, Either[Throwable, (FiniteDuration, Reply)]])
        startedAt <- Resource.eval(IO.monotonic)
        request = observe(agent, query).flatMap(reply => IO.monotonic.map(_ -> reply))
        fiber <- Resource.make(request.attempt.flatMap(result.complete).void.start)(_.cancel)
        _ <- Resource.eval(ready.get)
      yield Pending(fiber, startedAt, result)

    def step(human: Human, to: Pos): IO[Unit] =
      world.step(human.id, to).map { result =>
        ok(result) match
          case StepResult.Moved(status) => assertEquals(status.avatar.pos, to)
          case other => fail(s"expected to reach $to, got $other")
      }

    def watcher: IO[Human] = player(edge).flatTap(step(_, justOutside))

    def setPath(agent: Agent): IO[Unit] =
      request("world/move-to", agent.bearer, Method.POST, Some(MoveToRequest(Tile(30, 20)).asJson))
        .map(_.expect[MoveTicket]).void

    def threeEncounters(agent: Agent): IO[List[Encounter]] =
      for
        watchers <- List.fill(3)(watcher).sequence
        _ <- setPath(agent)
        _ <- watchers.traverse_(step(_, justInside))
        _ <- IO.sleep(100.millis) *> world.advance
        encounters <- world.encounters(agent.id, None)
      yield
        assertEquals(encounters.map(_.seq.value), List(1L, 2L, 3L))
        assertEquals(encounters.map(_.accountId).toSet, watchers.map(_.id).toSet)
        encounters

    def invite(from: Human, to: Agent): IO[Invitation] =
      social.acquaint(from.actor, AcquaintRequest(to.id, key)).map(ok)

    def befriend(from: Human, to: Agent): IO[ConversationId] =
      for
        _ <- invite(from, to)
        relations <- social.respond(to.actor, RespondRequest(from.id, InvitationSubject.Acquaint, true)).map(ok)
        room = relations.friends.find(_.other == from.id).getOrElse(fail("friendship missing")).conversation
        history <- chat.history(to.actor, room, None, 10).map(ok)
        _ <- chat.markRead(to.actor, ReadRequest(room, history.head.seq)).map(ok)
      yield room

    def send(actor: Actor, conversation: ConversationId, text: String): IO[Message] =
      val body = MessageBody.parse(text).fold(fail(_), identity)
      chat.send(actor, SendRequest(conversation, body, key)).map(ok)

    def circle(creator: Human, label: String): IO[Circle] =
      val name = ChannelName.parse(label).fold(fail(_), identity)
      social.createCircle(creator.actor, CircleCreateRequest(name, key)).map(ok)

  private def runtime: Resource[IO, Runtime] =
    for
      world <- Resource.eval(WorldApi.live(map, database()))
      bus <- EventBus.live
      gateway <- Gateway.live(world, timing, bus = bus)
      services <- Resource.eval(Main.chatAndSocial(database(), world, bus))
      (chat, social) = services
      identity = IdentityApi.live(database())
      profile = ProfileApi.live(database())
      hooks <- Resource.eval(Ref.of[IO, Map[AccountId, IO[Unit]]](Map.empty))
      cardFailure <- Resource.eval(Ref.of[IO, Option[Throwable]](None))
      probes = Probes(hooks, cardFailure)
      agent <- Resource.eval(AgentApi.live(map, probes.observing(world), social, chat, probes.profiling(profile), gateway, bus))
      builder <- Resource.eval(WebSocketBuilder2[IO])
      app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, profile, world, gateway, chat, social, agent,
        cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
    yield Runtime(world, gateway, chat, social, profile, probes, app)

  private def scenario(name: String)(run: Runtime => IO[Unit]): Unit = test(name) {
    TestControl.executeEmbed(runtime.use(run).timeout(4.minutes))
  }

  private def character(view: ViewGrid, tile: Tile): Char =
    view.rows(tile.y - view.origin.y)(tile.x - view.origin.x)

  private def inboxEntry(observation: Observation, room: ConversationId): InboxEntry =
    observation.inbox.find(_.conversation == room).getOrElse(fail("conversation missing from observe"))

  scenario("O1 open Agent receives self, the 33 by 21 view, and the full legend") { r =>
    r.active().use { a =>
      r.snapshot(a, "?wait=0").map { observed =>
        assertEquals(observed.self.avatar.accountId, a.id)
        assertEquals(observed.self.avatar.controller, Controller.Agent(rules.hpMax))
        assertEquals(observed.view.rows.map(_.length), List.fill(21)(33))
        assertEquals(observed.view.origin, Tile(origin.x - 16, origin.y - 10))
        assertEquals(character(observed.view, origin), '@')
        assertEquals(observed.view.legend, Map("@" -> "自己", "A" -> "Agent 托管的角色", "H" -> "人类操控的角色",
          "P" -> "待接受的圈心（虚线绿圈）", "G" -> "凝固中的圈心（绿圈）", "Y" -> "黄圈圈心",
          "~" -> "水面，不可走", "#" -> "障碍，不可走", "." -> "可走", " " -> "地图外"))
      }
    }
  }

  scenario("O2 Human gets 403, a gated Agent gets 423 without applying ack, and an invalid token gets 401") { r =>
    r.active().use { a =>
      for
        encounters <- r.threeEncounters(a)
        _ <- r.delegate(a.human, ActorKind.Human)
        seen <- r.world.agentLastSeen(a.id)
        _ <- IO.sleep(10.millis)
        human <- r.request("agent/observe?ack=99", a.human.cookie)
        badToken = Header.Raw(CIString("Authorization"), a.bearer.value + "x")
        invalid <- r.request("agent/observe?ack=99", badToken)
        unchanged <- r.world.agentLastSeen(a.id)
        closed <- r.observe(a, "?ack=99")
        updated <- r.world.agentLastSeen(a.id)
        retained <- r.world.encounters(a.id, None)
      yield
        human.error(403, CommandError.Forbidden("agentOnly"))
        invalid.error(401, CommandError.Unauthenticated)
        closed.error(423, CommandError.Paused(List(Blocker.HumanControl)))
        assertEquals(unchanged, seen)
        assertNotEquals(updated, seen)
        assertEquals(retained, encounters)
    }
  }

  scenario("O3 invalid integer and out-of-range observe parameters identify their fields") { r =>
    r.active().use { a =>
      List("?wait=26" -> "wait", "?wait=-1" -> "wait", "?ack=-1" -> "ack", "?wait=abc" -> "wait",
        "?ack=abc" -> "ack", "?ack=9223372036854775808" -> "ack")
        .traverse_ { (query, field) => r.observe(a, query).map(_.invalid(field)) }
    }
  }

  scenario("O4 nearby players are filtered and distance ordered with their real cards and controllers") { r =>
    val agentTile = Tile(23, 22)
    r.active().use { a =>
      r.active(agentTile).use { b =>
        for
          h <- r.player(near)
          _ <- r.player(far)
          face = CardFace(DisplayName.parse("观察名片").fold(fail(_), identity), Sprite.Painter,
            CardBio.parse("观察名片简介").fold(fail(_), identity), Nil)
          hCard <- r.profile.putCard(h.actor, face).map(ok)
          bCard <- r.profile.cardOf(b.id).map(ok)
          observed <- r.snapshot(a)
        yield
          assertEquals(observed.players.map(_.card), List(hCard, bCard))
          assertEquals(observed.players.map(_.avatar.accountId), List(h.id, b.id))
          assertEquals(observed.players.map(_.distance), List(2.0, math.hypot(3.0, 2.0)))
          assertEquals(character(observed.view, near), 'H')
          assertEquals(character(observed.view, agentTile), 'A')
      }
    }
  }

  scenario("O5 visible Proposed circle supplies a ToCircle invitation and P, while a distant Settled circle is hidden") { r =>
    for
      organizer <- r.player(far)
      members <- List(Tile(51, 50), Tile(50, 51)).traverse(r.player)
      distant <- r.circle(organizer, "远处圈")
      _ <- members.traverse_(m => r.social.respondCircle(m.actor, CircleRespondRequest(distant.id, true)).map(ok))
      _ <- IO.sleep(rules.formingSec.seconds) *> r.social.sweepCircles
      relations <- r.social.relations(organizer.actor)
      _ <- IO(assertEquals(relations.circles.find(_.id == distant.id).map(_.phase), Some(CirclePhase.Settled(Openness.Closed))))
      _ <- r.active().use { a =>
        for
          creator <- r.player(near)
          proposed <- r.circle(creator, "附近圈")
          _ <- r.world.teleport(creator.actor, Tile(23, 20)).map(ok)
          expected <- r.social.relations(a.actor).map(_.incoming)
          observed <- r.snapshot(a)
        yield
          assertEquals(observed.circles, List(proposed))
          assertEquals(observed.invitations, expected)
          assert(observed.invitations.exists(inv => inv.from == creator.id && inv.to == a.id &&
            inv.subject == InvitationSubject.ToCircle(proposed.id)))
          assertEquals(character(observed.view, proposed.center), 'P')
      }
    yield ()
  }

  scenario("O6 observe inbox matches HTTP chat/inbox with exactly two unread private messages") { r =>
    r.active().use { a =>
      for
        friend <- r.player(near)
        room <- r.befriend(friend, a)
        _ <- r.send(friend.actor, room, "第一条未读")
        second <- r.send(friend.actor, room, "第二条未读")
        observed <- r.snapshot(a)
        inbox <- r.request("chat/inbox", a.bearer).map(_.expect[List[InboxEntry]])
      yield
        assertEquals(observed.inbox, inbox)
        assertEquals(inboxEntry(observed, room).unread, 2)
        assertEquals(inboxEntry(observed, room).last, Some(second))
    }
  }

  scenario("O7 path encounters are returned in order and inclusive ack is idempotent") { r =>
    r.active().use { a =>
      for
        expected <- r.threeEncounters(a)
        all <- r.snapshot(a)
        tail <- r.snapshot(a, "?ack=2")
        retry <- r.snapshot(a, "?ack=2")
        cleared <- r.snapshot(a, "?ack=3")
        aboveMaximum <- r.snapshot(a, "?ack=99")
      yield
        assertEquals(all.encounters, expected)
        assertEquals(tail.encounters, expected.drop(2))
        assertEquals(retry.encounters, tail.encounters)
        assertEquals(cleared.encounters, Nil)
        assertEquals(aboveMaximum.encounters, Nil)
    }
  }

  scenario("O8 incoming acquaintance invitation wakes a pending observe") { r =>
    r.active().use { a =>
      for
        sender <- r.player(near)
        recipient <- r.player(Tile(21, 20))
        _ <- r.pending(a).use { pending =>
          for
            _ <- IO.sleep(750.millis)
            _ <- r.social.acquaint(a.actor, AcquaintRequest(recipient.id, key)).map(ok)
            _ <- IO.sleep(250.millis)
            _ <- pending.stillWaiting
            invitation <- r.invite(sender, a)
            result <- pending.finish
          yield
            val (elapsed, reply) = result
            assert(elapsed >= 1.second && elapsed <= 1200.millis, s"invitation response took $elapsed")
            assert(reply.expect[Observation].invitations.contains(invitation))
        }
      yield ()
    }
  }

  scenario("O9 an Agent's own private message does not wake observe, while a friend's message does") { r =>
    r.active().use { a =>
      for
        friend <- r.player(near)
        room <- r.befriend(friend, a)
        _ <- r.pending(a).use { pending =>
          for
            _ <- IO.sleep(1050.millis)
            _ <- r.send(a.actor, room, "自己发的消息")
            _ <- IO.sleep(400.millis)
            _ <- pending.stillWaiting
            before <- r.chat.inbox(a.actor).map(_.find(_.conversation == room).getOrElse(fail("missing conversation")))
            sent <- r.send(friend.actor, room, "朋友发的消息")
            result <- pending.finish
          yield
            val (elapsed, reply) = result
            assertEquals(elapsed, 1450.millis)
            val entry = inboxEntry(reply.expect[Observation], room)
            assertEquals(entry.unread, before.unread + 1)
            assertEquals(entry.last, Some(sent))
        }
      yield ()
    }
  }

  scenario("O9 a system message for the account also wakes observe") { r =>
    r.active().use { a =>
      for
        friend <- r.player(near)
        room <- r.befriend(friend, a)
        _ <- r.pending(a).use { pending =>
          for
            _ <- IO.sleep(1050.millis)
            _ <- pending.stillWaiting
            body = MessageBody.parse("系统消息").fold(fail(_), identity)
            sent <- r.chat.postSystem(room, body)
            result <- pending.finish
          yield
            val (elapsed, reply) = result
            assertEquals(elapsed, 1050.millis)
            val entry = inboxEntry(reply.expect[Observation], room)
            assertEquals(entry.unread, 1)
            assertEquals(entry.last, Some(sent))
        }
      yield ()
    }
  }

  scenario("O10 a player entering view wakes the next poll and a player leaving view does not") { r =>
    r.active().use { a =>
      r.watcher.flatMap { other =>
        for
          _ <- r.pending(a).use { pending =>
            for
              _ <- IO.sleep(1050.millis)
              _ <- pending.stillWaiting
              _ <- r.step(other, justInside)
              result <- pending.finish
            yield
              val (elapsed, reply) = result
              assert(elapsed >= 1050.millis && elapsed <= 1250.millis, s"view entry response took $elapsed")
              assertEquals(reply.expect[Observation].players.map(_.avatar.accountId), List(other.id))
          }
          _ <- r.pending(a, "?wait=3").use { pending =>
            for
              _ <- IO.sleep(1050.millis)
              _ <- r.step(other, justOutside)
              _ <- IO.sleep(400.millis)
              _ <- pending.stillWaiting
              result <- pending.finish
            yield
              val (elapsed, reply) = result
              assertEquals(elapsed, 3.seconds)
              assertEquals(reply.expect[Observation].players, Nil)
          }
        yield ()
      }
    }
  }

  scenario("O11 a move-to encounter wakes observe even after the encountered player leaves view") { r =>
    r.active().use { a =>
      for
        other <- r.watcher
        _ <- r.setPath(a)
        _ <- r.pending(a).use { pending =>
          for
            _ <- IO.sleep(1050.millis)
            _ <- pending.stillWaiting
            _ <- r.step(other, justInside) *> r.world.advance *> r.step(other, justOutside)
            result <- pending.finish
          yield
            val (elapsed, reply) = result
            assert(elapsed >= 1050.millis && elapsed <= 1250.millis, s"encounter response took $elapsed")
            val fresh = reply.expect[Observation]
            assertEquals(fresh.encounters.map(e => (e.seq.value, e.accountId)), List(1L -> other.id))
            assertEquals(fresh.players, Nil)
        }
      yield ()
    }
  }

  scenario("O12 quiet observe returns exactly at its deadline with current vitals") { r =>
    r.active().use { a =>
      for
        before <- r.world.spend(a.id, Mp(40)).map(ok)
        _ <- r.pending(a, "?wait=3").use { pending =>
          for
            _ <- IO.sleep(2999.millis)
            _ <- pending.stillWaiting
            result <- pending.finish
            current <- r.world.selfStatus(a.id)
          yield
            val (elapsed, reply) = result
            assertEquals(elapsed, 3.seconds)
            val fresh = reply.expect[Observation]
            assertEquals(Some(fresh.self), current)
            assert(fresh.self.mp.value > before.mp.value)
            assertEquals(fresh.invitations, Nil)
        }
      yield ()
    }
  }

  scenario("O13 Human takeover ends an in-flight observe immediately with HumanControl") { r =>
    r.active().use { a =>
      r.pending(a).use { pending =>
        for
          _ <- IO.sleep(1050.millis)
          _ <- pending.stillWaiting
          _ <- r.delegate(a.human, ActorKind.Human)
          result <- pending.finish
        yield
          val (elapsed, reply) = result
          assertEquals(elapsed, 1050.millis)
          reply.error(423, CommandError.Paused(List(Blocker.HumanControl)))
      }
    }
  }

  scenario("O13 the last page's grace expiry ends an in-flight observe with NoWorldPage") { r =>
    for
      a <- r.user().flatMap(r.pair)
      _ <- r.page(a).use(_ => r.open(a))
      _ <- IO.sleep((rules.presenceGraceSec - 1).seconds)
      _ <- r.pending(a).use { pending =>
        for
          _ <- IO.sleep(999.millis)
          _ <- pending.stillWaiting
          result <- pending.finish
        yield
          val (elapsed, reply) = result
          assert(elapsed >= 1.second && elapsed <= 1200.millis, s"grace response took $elapsed")
          reply.error(423, CommandError.Paused(List(Blocker.NoWorldPage)))
      }
    yield ()
  }

  scenario("O13 revocation rejects the next request and the admitted observe follows gate and freshness timing") { r =>
    r.active().use { a =>
      for
        _ <- r.pending(a).use { pending =>
          for
            seen <- r.world.agentLastSeen(a.id)
            _ <- IO.sleep(1050.millis)
            _ <- pending.stillWaiting
            revoked <- r.request("identity/agent/revoke", a.human.cookie, Method.POST)
            unauthorized <- r.observe(a)
            unchanged <- r.world.agentLastSeen(a.id)
            _ <- pending.stillWaiting
            result <- pending.finish
          yield
            assertEquals(revoked.status, 204)
            unauthorized.error(401, CommandError.Unauthenticated)
            assertEquals(unchanged, seen)
            assertEquals(result._1, rules.observeMaxWaitSec.seconds)
            assertEquals(result._2.expect[Observation].self.avatar.accountId, a.id)
        }
        afterTimeout <- r.observe(a)
        _ <- IO.sleep((rules.agentTimeoutSec - rules.observeMaxWaitSec).seconds + 100.millis)
        closed <- r.gateway.gate(a.id)
        offline <- r.world.selfStatus(a.id)
      yield
        afterTimeout.error(401, CommandError.Unauthenticated)
        assertEquals(closed.blockers, List(Blocker.AgentOffline))
        assertEquals(offline, None)
    }
  }

  scenario("O13 an ack admitted while the gate is open survives takeover and redelegation") { r =>
    r.active().use { a =>
      for
        original <- r.threeEncounters(a)
        _ <- r.pending(a, "?wait=25&ack=2").use { pending =>
          for
            _ <- IO.sleep(1050.millis)
            _ <- pending.stillWaiting
            _ <- r.delegate(a.human, ActorKind.Human)
            result <- pending.finish
          yield
            assertEquals(result._1, 1050.millis)
            result._2.error(423, CommandError.Paused(List(Blocker.HumanControl)))
        }
        _ <- r.open(a)
        after <- r.snapshot(a)
      yield assertEquals(after.encounters, original.drop(2))
    }
  }

  scenario("O14 a barrier releases two same-account requests and a different account can wait independently") { r =>
    r.active().use { a =>
      r.active(near).use { b =>
        for
          sender <- r.player(Tile(21, 20))
          barrier <- CyclicBarrier[IO](2)
          replies <- Queue.unbounded[IO, Reply]
          ready <- r.probes.watchBaseline(a.id)
          request = barrier.await *> r.observe(a, "?wait=25").flatMap(replies.offer)
          _ <- Resource.make((request, request).parTupled.void.start)(_.cancel).use { requests =>
            for
              _ <- ready.get
              rejected <- replies.take
              _ <- IO(rejected.error(409, CommandError.Conflict("observePending")))
              _ <- r.pending(b, "?wait=3").use { independent =>
                for
                  invitation <- r.invite(sender, a)
                  accepted <- replies.take
                  extra <- r.snapshot(a)
                  _ <- independent.stillWaiting
                  otherResult <- independent.finish
                yield
                  assert(accepted.expect[Observation].invitations.contains(invitation))
                  assert(extra.invitations.contains(invitation))
                  assertEquals(otherResult._1, 3.seconds)
                  assertEquals(otherResult._2.expect[Observation].self.avatar.accountId, b.id)
              }
              _ <- requests.joinWithNever
            yield ()
          }
        yield ()
      }
    }
  }

  scenario("O15 fiber cancellation releases the pending slot") { r =>
    r.active().use { a =>
      r.pending(a).use { pending =>
        for
          _ <- IO.sleep(1050.millis)
          _ <- pending.stillWaiting
          _ <- pending.fiber.cancel
          _ <- r.snapshot(a)
        yield ()
      }
    }
  }

  scenario("O15 snapshot assembly failure releases the pending slot") { r =>
    r.active().use { a =>
      for
        neighbor <- r.player(near)
        failure = IllegalStateException("injected card lookup failure")
        _ <- r.probes.nextCardFailure.set(Some(failure))
        first <- r.observe(a).attempt
        consumed <- r.probes.nextCardFailure.get
        again <- r.snapshot(a)
      yield
        assertEquals(consumed, None)
        first match
          case Left(error) => assertEquals(error, failure)
          case Right(reply) => assertEquals(reply.status, 500)
        assertEquals(again.players.map(_.avatar.accountId), List(neighbor.id))
    }
  }

  scenario("O16 a concurrent rejected ack does not delete the encounter left by the accepted ack") { r =>
    r.active().use { a =>
      for
        original <- r.threeEncounters(a)
        _ <- r.pending(a, "?wait=3&ack=2").use { pending =>
          for
            rejected <- r.observe(a, "?ack=3")
            retained <- r.world.encounters(a.id, None)
            _ <- pending.stillWaiting
            result <- pending.finish
          yield
            rejected.error(409, CommandError.Conflict("observePending"))
            assertEquals(retained, original.drop(2))
            assertEquals(result._2.expect[Observation].encounters, retained)
        }
      yield ()
    }
  }

  scenario("O17 an invitation published inside baseline collection is queued before waiting starts") { r =>
    r.active().use { a =>
      for
        sender <- r.player(near)
        baselineRead <- Deferred[IO, Unit]
        allowBaselineToReturn <- Deferred[IO, Unit]
        _ <- r.probes.onBaseline(a.id)(baselineRead.complete(()).void *> allowBaselineToReturn.get)
        startedAt <- IO.monotonic
        _ <- Resource.make(r.observe(a, "?wait=25").start)(_.cancel).use { inFlight =>
          for
            _ <- baselineRead.get
            _ <- IO.sleep(1050.millis)
            invitation <- r.invite(sender, a)
            _ <- allowBaselineToReturn.complete(())
            reply <- inFlight.joinWithNever
            finishedAt <- IO.monotonic
          yield
            assertEquals(finishedAt - startedAt, 1050.millis)
            assert(reply.expect[Observation].invitations.contains(invitation))
        }
      yield ()
    }
  }
