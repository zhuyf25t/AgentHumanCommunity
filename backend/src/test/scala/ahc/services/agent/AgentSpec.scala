package ahc.services.agent

import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.agent.api.AgentApi
import ahc.services.agent.objects.*
import ahc.services.chat.api.ChatApi
import ahc.services.chat.objects.{Message, ReadRequest, SendRequest}
import ahc.services.chat.objects.ChatTypes.{ConversationId, MessageBody}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, AgentCredential, PairingCodeIssued, PairRequest, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.{AccountId, Email, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{EventBus, Gateway, GatewayTiming}
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.ChannelName
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.{Blocker, CommandError}
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{IO, Resource}
import cats.syntax.all.*
import com.comcast.ip4s.*
import org.http4s.ember.server.EmberServerBuilder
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
  override def munitIOTimeout: Duration = 100.seconds
  private val rules = GameRules.default
  private val origin = Tile(20, 20)
  private val near = Tile(22, 20)
  private val far = Tile(50, 50)
  private val edge = Tile(origin.x, origin.y + rules.visionRadius)
  private val justOutside = edge.next(Facing.S)
  private val grid = WalkGrid.from(64, 64, Vector.fill(64 * 64)(Terrain.Plaza)).fold(fail(_), identity)
  private val map = LoadedMap(MapMeta("agent-test", 64, 64, 16, origin, "agent fixture"), grid)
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
    ).flatMap { _ =>
      val migrate = admin { statement =>
        statement.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
      }
      Resource.eval(migrate) *> {
        val pool = new com.zaxxer.hikari.HikariConfig()
        val separator = if db.url.contains("?") then "&" else "?"
        pool.setJdbcUrl(s"${db.url}${separator}currentSchema=$schema,public")
        pool.setUsername(db.user)
        pool.setPassword(db.password)
        pool.setMaximumPoolSize(10)
        doobie.hikari.HikariTransactor.fromHikariConfig[IO](pool)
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

  private case class Runtime(world: WorldApi, gateway: Gateway, chat: ChatApi, social: SocialApi,
      app: HttpApp[IO], advanceAskClock: Long => IO[Unit]):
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
        body: Option[Json] = None, retryKey: Option[IdempotencyKey] = None): IO[Reply] =
      val base = Request[IO](method, Uri.unsafeFromString(s"/api/v1/$path")).putHeaders(credentials)
      val entity = body.fold(base)(json => base.withEntity(json.noSpaces)
        .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
      val req = if method == Method.POST then entity.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1")) else entity
      val keyed = retryKey.fold(req)(k => req.putHeaders(Header.Raw(CIString("Idempotency-Key"), k.value.toString)))
      app.run(keyed).flatMap(response => response.as[String].map(Reply(response.status.code, _)))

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

    def waitFor(agent: Agent, after: Long = 0, timeout: Int = 0): IO[AgentDigest] =
      request(s"agent/wait?after=$after&timeout=$timeout", agent.bearer).map(_.expect[AgentDigest])
    def look(agent: Agent): IO[AgentView] = request("agent/look", agent.bearer).map(_.expect[AgentView])
    def act(agent: Agent, action: AgentAction): IO[Reply] =
      request("agent/act", agent.bearer, Method.POST, Some(Json.obj("action" -> action.asJson)))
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
      offset <- Resource.eval(cats.effect.Ref.of[IO, Long](0L))
      now = (Timestamp.now, offset.get).mapN((at, seconds) => at.plusSeconds(seconds))
      agent <- Resource.eval(AgentApi.withClock(world, social, chat, profile, gateway, bus, now))
      _ <- agent.listen
      builder <- Resource.eval(WebSocketBuilder2[IO])
      app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, profile, world, gateway, chat, social, agent,
        cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
    yield Runtime(world, gateway, chat, social, app, seconds => offset.update(_ + seconds))

  private def scenario(name: String)(run: Runtime => IO[Unit]): Unit =
    test(name)(runtime.use(run).timeout(90.seconds))

  private def until[A](read: IO[A])(p: A => Boolean): IO[A] =
    read.flatMap(a => if p(a) then IO.pure(a) else IO.sleep(10.millis) *> IO.defer(until(read)(p)))

  scenario("A4/A5 real wait and look with five peers, two circles and three unread chats") { r =>
    r.active().use { agent =>
      val privateId = "(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64}".r
      for
        people <- List(Tile(21,20), Tile(22,20), Tile(23,20), Tile(19,20), Tile(18,20)).traverse(r.player)
        rooms <- people.take(3).traverse(r.befriend(_, agent))
        _ <- r.circle(people(3), "水边")
        _ <- r.circle(people(4), "书角")
        _ <- r.world.advance
        _ <- people.take(3).zip(rooms).traverse_ { (person, room) => r.send(person.actor, room, "下午见") }
        settled <- until(r.waitFor(agent))(_.events.count(_.event.isInstanceOf[AgentEvent.Said]) >= 3)
        _ <- r.send(people.head.actor, rooms.head, "一起散步")
        wire <- r.request(s"agent/wait?after=${settled.cursor}&timeout=5", agent.bearer)
        look <- r.request("agent/look", agent.bearer)
        sample = wire.expect[AgentDigest]
        view = look.expect[AgentView]
        rawBytes = wire.raw.getBytes(java.nio.charset.StandardCharsets.UTF_8)
        bytes = rawBytes.length
        _ <- IO.println(s"049 A4-A5 waitBytes=$bytes sampleBase64=${java.util.Base64.getEncoder.encodeToString(rawBytes)}")
        _ <- IO {
          List(view, sample.view).foreach { v =>
            assertEquals(v.nearby.size, 5)
            assertEquals(v.circles.map(_.name.value).toSet, Set("水边", "书角"))
            assertEquals(v.chats.size, 3)
            assertEquals(v.chats.map(_.unread).sorted, List(1,1,2))
            assertEquals(v.nearby.map(_.dist), v.nearby.map(_.dist).sorted)
            assert(v.chats.forall(_.lines.size <= 3))
            assertEquals(v.me.place, None)
          }
          assert(sample.events.exists(e => e.event match
            case AgentEvent.Said(_, _, l) => l.text.value == "一起散步"
            case _ => false))
          assert(!sample.gap)
          assert(privateId.findFirstIn(wire.raw + look.raw).isEmpty)
          assert(bytes <= 4096, s"$bytes bytes")
        }
        // Drive 205 real world completions; the HTTP cursor must report actual loss.
        _ <- (1 to 205).toList.traverse_ { _ =>
          r.world.setBody(agent.id, BodyMode.GoTo(sample.view.me.tile), None, None).map(ok) *> r.world.advance
        }
        overflow <- until(r.waitFor(agent))(_.cursor >= sample.cursor + 205)
      yield
        assert(overflow.gap)
        assertEquals(overflow.events.size, 200)
        assertEquals(overflow.events.map(_.seq), (overflow.cursor - 199 to overflow.cursor).toList)
    }
  }

  scenario("wait and history reject malformed input, human credentials and closed gates") { r =>
    r.active().use { agent => for
      _ <- List(("wait?after=x","after"), ("wait?timeout=-1","timeout"), ("wait?timeout=26","timeout"),
        ("history?ref=no","ref"), ("history?ref=12345678&limit=21","limit")).traverse_ { (path, field) =>
          r.request("agent/" + path, agent.bearer).map(_.invalid(field))
        }
      human <- r.request("agent/look", agent.human.cookie)
      bad <- r.request("agent/look", Header.Raw(CIString("Authorization"), "Bearer invalid"))
      removed <- r.request("agent/observe", agent.bearer)
      _ <- r.delegate(agent.human, ActorKind.Human)
      gated <- r.request("agent/wait?timeout=0", agent.bearer)
    yield {
      human.error(403, CommandError.Forbidden("agentOnly"))
      assertEquals(bad.status, 401)
      assertEquals(removed.status, 404)
      gated.error(423, CommandError.Paused(List(Blocker.HumanControl)))
    }
    }
  }

  scenario("one outstanding wait per account; cancellation and gate closure release the slot") { r =>
    r.active().use { agent => for
      initial <- r.waitFor(agent)
      pending = r.request(s"agent/wait?after=${initial.cursor}&timeout=10", agent.bearer)
      _ <- pending.background.use { _ =>
        IO.sleep(100.millis) *> r.request("agent/wait?timeout=0", agent.bearer).map(_.error(409, CommandError.Conflict("wait already pending")))
      }
      snapshots <- (r.waitFor(agent), r.waitFor(agent)).parTupled
      again <- r.waitFor(agent)
      gateReply <- pending.background.use { result =>
        IO.sleep(100.millis) *> r.delegate(agent.human, ActorKind.Human) *> result.flatMap(_.embedNever)
      }
    yield {
      assertEquals(snapshots._1.cursor, snapshots._2.cursor)
      assert(again.events.isEmpty)
      gateReply.error(423, CommandError.Paused(List(Blocker.HumanControl)))
    }
    }
  }

  scenario("agent actions resolve only visible targets, send and read messages, draw and leave a circle") { r =>
    r.active().use { agent => for
      peer <- r.player(near)
      invisible <- r.player(far)
      h = peer.actor.account.handle
      badFollow <- r.act(agent, AgentAction.Body(BodyMode.Follow(invisible.actor.account.handle)))
      stranger <- r.act(agent, AgentAction.Say("@" + h.value, MessageBody.parse("你好").toOption.get, key))
      greet <- r.act(agent, AgentAction.Greet(h, key))
      _ <- r.social.respond(peer.actor, RespondRequest(agent.id, InvitationSubject.Acquaint, true)).map(ok)
      rel <- r.social.relations(agent.actor)
      room = rel.friends.find(_.other == peer.id).get.conversation
      _ <- r.send(peer.actor, room, "欢迎")
      read <- r.act(agent, AgentAction.Read(ShortRef.from(room.value)))
      said <- r.act(agent, AgentAction.Say("@" + h.value, MessageBody.parse("你好").toOption.get, key))
      history <- r.request(s"agent/history?ref=${ShortRef.from(room.value).value}&limit=1", agent.bearer)
      named = ChannelName.parse("同行").toOption.get
      circle <- r.act(agent, AgentAction.DrawCircle(named, key)).map(_.expect[AgentView].circles.find(_.name == named).get)
      stay <- r.act(agent, AgentAction.Body(BodyMode.Stay(circle.ref)))
      left <- r.act(agent, AgentAction.Leave(circle.ref))
      ask <- r.act(agent, AgentAction.Ask("选哪项", List("甲","乙")))
    yield {
      assertEquals(badFollow.status, 404)
      assertEquals(stranger.status, 403)
      assertEquals(greet.status, 200)
      assert(read.expect[AgentView].chats.isEmpty)
      assert(said.expect[AgentView].chats.isEmpty)
      assertEquals(history.expect[List[Line]].map(_.text.value), List("你好"))
      assertEquals(stay.expect[AgentView].me.body, BodyMode.Stay(circle.ref))
      assertEquals(left.status, 200)
      assertEquals(ask.status, 200)
    }
    }
  }

  scenario("M6.2 a pending greeting explains itself; the agent may block and the owner is told; unblock stays human-only") { r =>
    r.active().use { agent => for
      peer <- r.player(near)
      h = peer.actor.account.handle
      greet <- r.act(agent, AgentAction.Greet(h, key, Some(MessageBody.parse("你好，我也喜欢攀岩").toOption.get)))
      early <- r.act(agent, AgentAction.Say("@" + h.value, MessageBody.parse("在吗").toOption.get, key))
      noReason <- r.act(agent, AgentAction.Block(h, " "))
      blocked <- r.act(agent, AgentAction.Block(h, "反复发广告"))
      asks <- r.request("agent/asks", agent.human.cookie).map(_.expect[List[OwnerAsk]])
      unblock <- r.request("social/unblock", agent.bearer, Method.POST, Some(Json.obj("other" -> peer.id.asJson)))
      rel <- r.social.relations(agent.actor)
    yield {
      assertEquals(greet.status, 200)
      early.error(403, CommandError.Forbidden("pendingAcquaint"))
      assertEquals(noReason.status, 400)
      assertEquals(blocked.status, 200)
      assert(asks.exists(a => a.question.contains("@" + h.value) && a.question.contains("反复发广告")), asks.toString)
      unblock.error(403, CommandError.Forbidden("humanOnly"))
      assert(rel.blocked.contains(peer.id))
    }
    }
  }
  scenario("054 A2 validates Unicode lengths and unique options, caps pending asks and replays within 24 hours") { r =>
    r.active().use { agent =>
      val action: AgentAction.Ask = AgentAction.Ask("🌱" * 140, List("🌱" * 20, "稍后"))
      val k = key
      def post(a: AgentAction.Ask, retry: IdempotencyKey) = r.request("agent/act", agent.bearer, Method.POST,
        Some(Json.obj("action" -> (a: AgentAction).asJson)), Some(retry))
      def pending = r.request("agent/asks", agent.human.cookie).map(_.expect[List[OwnerAsk]])
      for
        _ <- List("", " ", "🌱" * 141).traverse_(s => r.act(agent, action.copy(question = s)).map(_.invalid("question")))
        _ <- List(List("一"), List("一","二","三","四","五"), List("","二"), List("一","一"),
          List("🌱" * 21,"二")).traverse_(opts => r.act(agent, action.copy(options = opts)).map(_.invalid("options")))
        twins <- (post(action, k), post(action, k)).parTupled
        initial <- pending
        _ <- (1 to 4).toList.traverse_(n => r.act(agent, action.copy(question = s"问题$n")).map(_.expect[AgentView]))
        all <- pending
        limit <- r.act(agent, action)
        mismatch <- post(action.copy(question = "另一件事"), k)
        outsider <- r.user()
        privateList <- r.request("agent/asks", outsider.cookie)
        answer = Some(AskAnswerRequest(initial.head.id, 1).asJson)
        forbidden <- r.request("agent/asks/answer", agent.bearer, Method.POST, answer)
        foreign <- r.request("agent/asks/answer", outsider.cookie, Method.POST, answer)
        bad <- r.request("agent/asks/answer", agent.human.cookie, Method.POST, Some(AskAnswerRequest(initial.head.id, 2).asJson))
        _ <- r.delegate(agent.human, ActorKind.Human)
        kept <- pending
        replies <- (r.request("agent/asks/answer", agent.human.cookie, Method.POST, answer),
          r.request("agent/asks/answer", agent.human.cookie, Method.POST, answer)).parTupled
        _ <- r.open(agent)
        heard <- r.waitFor(agent)
        repeat <- post(action, k)
        _ <- r.advanceAskClock(1800)
        _ <- until(r.waitFor(agent))(_.events.count(_.event match
          case AgentEvent.Answered(_, -1) => true
          case _ => false) == 4).timeout(4.seconds)
        expired <- pending
        afterClose <- post(action, k)
        none <- pending
        _ <- r.advanceAskClock(86400)
        fresh <- post(action, k)
        reopened <- pending
      yield
        assertEquals(List(twins._1.status, twins._2.status), List(200,200))
        assertEquals(twins._1.raw, twins._2.raw)
        assertEquals(initial.map(_.id.value), List(k.value))
        assertEquals(initial.head.expiresAt, initial.head.askedAt.plusSeconds(1800))
        assertEquals(all.map(_.question), action.question :: (1 to 4).map(n => s"问题$n").toList)
        assertEquals(all.map(_.askedAt), all.map(_.askedAt).sorted)
        limit.error(409, CommandError.Conflict("too many asks"))
        mismatch.error(409, CommandError.Conflict("idempotencyKey"))
        assertEquals(privateList.expect[List[OwnerAsk]], Nil)
        forbidden.error(403, CommandError.Forbidden("humanOnly"))
        assertEquals(foreign.status, 409)
        bad.invalid("choice")
        assertEquals(kept, all)
        assertEquals(List(replies._1.status, replies._2.status).sorted, List(204,409))
        assertEquals(heard.events.count(_.event == AgentEvent.Answered(ShortRef.from(k.value), 1)), 1)
        assertEquals(repeat.raw, twins._1.raw)
        assert(expired.isEmpty && none.isEmpty)
        assertEquals(afterClose.raw, twins._1.raw)
        assertEquals(fresh.status, 200)
        assertEquals(reopened.size, 1)
    }
  }

  scenario("057 A2 agent credentials cannot initiate or answer a permanent friendship invitation") { r =>
    r.active().use { agent =>
      for
        peer <- r.player(near)
        room <- r.befriend(peer, agent)
        _ <- List(peer.actor, agent.actor).traverse_(who => (1 to 3).toList.traverse_(n => r.send(who, room, s"DM $n")))
        target = PromoteRequest(peer.id)
        direct <- r.request("social/friend/promote", agent.bearer, Method.POST, Some(target.asJson))
        action <- r.act(agent, AgentAction.Promote(peer.actor.account.handle))
        invitation <- r.social.promote(peer.actor, PromoteRequest(agent.id)).map(ok)
        denied <- r.act(agent, AgentAction.Answer("@" + peer.actor.account.handle.value, true))
        stillPending <- r.social.requests(agent.human.actor)
      yield
        List(direct, action, denied).foreach(_.error(403, CommandError.Forbidden("humanOnly")))
        assertEquals(stillPending.pending, List(invitation))
    }
  }

  scenario("056 A4 agent answers with GoTo, enters the circle and stays; InviteTo replays the first result") { r =>
    r.active(Tile(27, 20)).use { agent =>
      for
        owner <- r.player(origin)
        member <- r.player(near)
        c <- r.circle(owner, "同行")
        _ <- r.social.respondCircle(member.actor, CircleRespondRequest(c.id, true)).map(ok)
        _ <- r.social.inviteCircle(owner.actor, CircleInviteRequest(c.id, agent.id, key)).map(ok)
        ref = ShortRef.from(c.id.value)
        start <- r.act(agent, AgentAction.Answer(ref.value, true)).map(_.expect[AgentView])
        _ <- IO(assert(start.me.body.isInstanceOf[BodyMode.GoTo]))
        joined <- until(IO.sleep(100.millis) *> r.world.advance *> r.social.sweepCircles *> r.look(agent))(
          _.me.body == BodyMode.Stay(ref)).timeout(12.seconds)
        _ <- IO(assertEquals(joined.me.inCircle, Some(ref)))
        rel <- r.social.relations(owner.actor)
        _ <- IO(assert(rel.circles.find(_.id == c.id).exists(_.members.contains(agent.id))))
        other <- r.player(Tile(26, 21))
        action = AgentAction.InviteTo(other.actor.account.handle, ref)
        post = Some(Json.obj("action" -> action.asJson))
        retry = Some(key)
        first <- r.request("agent/act", agent.bearer, Method.POST, post, retry)
        _ <- r.social.respondCircle(other.actor, CircleRespondRequest(c.id, false)).map(ok)
        _ <- r.world.leave(other.id)
        again <- r.request("agent/act", agent.bearer, Method.POST, post, retry)
        negativeKey = Some(key)
        absent <- r.request("agent/act", agent.bearer, Method.POST, post, negativeKey)
        _ <- r.world.enter(other.id)
        absentReplay <- r.request("agent/act", agent.bearer, Method.POST, post, negativeKey)
        different = AgentAction.InviteTo(owner.actor.account.handle, ref)
        reused <- r.request("agent/act", agent.bearer, Method.POST, Some(Json.obj("action" -> different.asJson)), retry)
      yield
        assertEquals(first.status, 200)
        assertEquals(again.raw, first.raw)
        assertEquals(absent.status, 404)
        assertEquals((absentReplay.status, absentReplay.raw), (absent.status, absent.raw))
        reused.error(409, CommandError.Conflict("idempotencyKey"))
    }
  }

  scenario("056 A6 twenty-five concurrent authenticated HTTP greetings fill the inbox and promote three") { r =>
    import java.net.URI
    import java.net.http.{HttpClient, HttpRequest, HttpResponse}
    val tiles = (for
      dx <- -4 to 4
      dy <- -4 to 4
      if dx * dx + dy * dy > 0 && dx * dx + dy * dy <= 16
    yield Tile(origin.x + dx, origin.y + dy)).take(25).toList
    val client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()
    EmberServerBuilder.default[IO].withHost(ipv4"127.0.0.1").withPort(port"0").withHttpApp(r.app).build.use { server =>
      def wire(h: Human, path: String, body: Option[Json] = None): IO[Reply] =
        val base = HttpRequest.newBuilder(URI.create(s"http://127.0.0.1:${server.address.getPort}/api/v1/$path"))
          .header("Cookie", h.cookie.value)
        val req = body.fold(base.GET())(json => base.header("Content-Type", "application/json").header("X-AHC-CSRF", "1")
          .POST(HttpRequest.BodyPublishers.ofString(json.noSpaces)))
        IO.fromCompletableFuture(IO(client.sendAsync(req.build(), HttpResponse.BodyHandlers.ofString())))
          .map(reply => Reply(reply.statusCode(), reply.body()))

      for
        receiver <- r.player(origin)
        people <- tiles.traverse(r.player)
        replies <- people.parTraverse(h => wire(h, "social/friend/acquaint", Some(AcquaintRequest(receiver.id, key).asJson)))
        _ <- IO(assertEquals(replies.map(_.status).distinct, List(200)))
        before <- wire(receiver, "social/requests").map(_.expect[Requests])
        _ <- before.pending.take(3).traverse_ { inv =>
          wire(receiver, "social/friend/respond", Some(RespondRequest(inv.from, inv.subject, false).asJson)).map(_.expect[Relations])
        }
        after <- wire(receiver, "social/requests").map(_.expect[Requests])
        _ <- IO.println(s"056 A6 accounts=${people.size} HTTP_200=${replies.count(_.status == 200)} before=(${before.pending.size},${before.queued}) after3=(${after.pending.size},${after.queued})")
      yield
        assertEquals((before.pending.size, before.queued), (20, 5))
        assertEquals((after.pending.size, after.queued), (20, 2))
        assertEquals(after.pending.take(17).map(_.from), before.pending.drop(3).map(_.from))
        assertEquals(after.pending.map(_.from).distinct.size, 20)
    }
  }

  scenario("A6 entering view wakes a real HTTP wait at 10 Hz, fifty independent crossings") { r =>
    r.active().use { agent =>
      val moving = fs2.Stream.awakeEvery[IO](100.millis).evalMap(_ => r.world.advance).compile.drain
      moving.background.use { _ =>
        (1 to 50).toList.traverse { i => for
          person <- r.player(justOutside)
          base <- r.waitFor(agent)
          sample <- r.waitFor(agent, base.cursor, 4).background.use { result => for
            _ <- IO.sleep(30.millis)
            start <- IO.monotonic
            _ <- r.world.walk(person.id, Facing.N).map(ok)
            reply <- result.flatMap(_.embedNever)
            finish <- IO.monotonic
            received <- IO.realTimeInstant
            crossing = reply.events.find(_.event == AgentEvent.Approached(person.actor.account.handle)).getOrElse(fail(s"round $i"))
          yield (java.time.Duration.between(crossing.at.instant, received).toMillis, (finish - start).toMillis) }
          _ <- r.world.leave(person.id)
          // The immediate departure is inside the same person's debounce window.
          _ <- r.world.advance
        yield sample }.flatMap { measured =>
          val latencies = measured.map(_._1)
          val p95 = latencies.sorted.apply(47)
          IO.println(s"049 A6 entry-to-digest ms=${latencies.mkString(",")} p95=$p95 input-to-digest=${measured.map(_._2).mkString(",")}") *>
            IO(assert(p95 <= 300, s"p95 = $p95 ms"))
        }
      }
    }
  }
