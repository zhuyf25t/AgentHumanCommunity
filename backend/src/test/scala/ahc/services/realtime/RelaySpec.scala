package ahc.services.realtime

import ahc.Load
import ahc.services.agent.api.AgentApi
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.chat.api.{ChatApi, ChatEvents, ConversationAccess, ConversationCategory}
import ahc.services.chat.objects.{AccessMode, Author, ChatEvent, ConversationKind, Message, SendRequest}
import ahc.services.chat.objects.ChatTypes.{ConversationId, MessageBody}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, PairRequest, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.{AccountId, AgentToken, Email, Handle, SessionToken}
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{EventBus, Gateway, GatewayTiming}
import ahc.services.realtime.objects.{Event, ServerFrame, TabRole}
import ahc.services.social.api.{SocialApi, SocialEvents}
import ahc.services.social.objects.*
import ahc.services.social.objects.SocialTypes.ChannelName
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.{Blocker, CommandError}
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{CyclicBarrier, Queue}
import cats.syntax.all.*
import com.zaxxer.hikari.HikariConfig
import doobie.Transactor
import doobie.hikari.HikariTransactor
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

import java.sql.{DriverManager, SQLException, Statement}
import java.time.{Instant, OffsetDateTime, ZoneOffset}
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import scala.concurrent.duration.*
import scala.util.Using

class RelaySpec extends CatsEffectSuite:
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val rules = GameRules.default
  private val timing = GatewayTiming.from(rules).copy(ping = 30.millis, sweep = 10.millis)
  private val origin = Tile(20, 20)
  private val inside = Tile(21, 20)
  private val viewer = Tile(30, 20)
  private val far = Tile(40, 20)
  private val grid = WalkGrid.from(64, 64, Vector.fill(64 * 64)(Terrain.Plaza)).fold(fail(_), identity)
  private val map = LoadedMap(MapMeta("relay-test", 64, 64, 16, origin, "relay fixture"), grid)
  private val name = ChannelName.parse("Relay circle").fold(fail(_), identity)

  private def key(): IdempotencyKey = IdempotencyKey(UUID.randomUUID())
  private def body(text: String): MessageBody = MessageBody.parse(text).fold(fail(_), identity)
  private def ok[A](result: Either[CommandError, A]): A = result.fold(error => fail(s"unexpected $error"), identity)
  private def await[A](label: String, limit: FiniteDuration = 5.seconds)(read: IO[A]): IO[A] =
    read.timeoutTo(limit, IO.raiseError(new AssertionError(s"Timed out waiting for $label")))

  private def database: Resource[IO, Transactor[IO]] = Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_relay_" + UUID.randomUUID().toString.replace("-", "")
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
      }
    }.flatMap { _ =>
      val separator = if db.url.contains("?") then "&" else "?"
      val pool = new HikariConfig()
      pool.setJdbcUrl(s"${db.url}${separator}currentSchema=$schema,public")
      pool.setUsername(db.user)
      pool.setPassword(db.password)
      pool.setMaximumPoolSize(10)
      HikariTransactor.fromHikariConfig[IO](pool)
    }
  }

  private case class User(actor: Actor, token: SessionToken):
    def id: AccountId = actor.account.id
    def cookie: Header.Raw = Header.Raw(CIString("Cookie"), s"${Auth.sessionCookie}=${token.value}")
    override def toString: String = actor.account.handle.value

  private case class Runtime(xa: Transactor[IO], clock: Ref[IO, Timestamp], world: WorldApi, gateway: Gateway,
      bus: EventBus, chat: ChatApi, social: SocialApi, identityApi: IdentityApi, auth: Auth, app: HttpApp[IO]):
    def user(index: Int, tile: Tile = origin, mp: Mp = rules.mpMax): IO[User] =
      val uuid = new UUID(0L, index.toLong)
      val login = s"relay_$index"
      val email = Email.parse(s"$login@example.invalid").fold(fail(_), identity)
      val handle = Handle.parse(login).fold(fail(_), identity)
      val at = start.instant.atOffset(ZoneOffset.UTC)
      for
        token <- SessionSecret.generate
        _ <- (sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
                    VALUES ($uuid, ${email.value}, $login, 'unused', $at)""".update.run *>
              sql"""INSERT INTO avatars (account_id,tile_x,tile_y,delegation,mp,hp,vitals_at)
                    VALUES ($uuid,${tile.x},${tile.y},'human',${mp.value},${rules.hpMax.value},$at)""".update.run *>
              sql"""INSERT INTO human_sessions(token_hash,account_id,expires_at)
                    VALUES (${SessionSecret.digest(token)},$uuid,now() + interval '1 day')""".update.run).transact(xa)
      yield User(Actor(Account(AccountId(uuid), email, handle), ActorKind.Human), token)

    def post[A: Decoder](path: String, credentials: Header.Raw, payload: Json): IO[Either[CommandError, A]] =
      val req = Request[IO](Method.POST, Uri.unsafeFromString(s"/api/v1/$path")).withEntity(payload.noSpaces)
        .putHeaders(credentials, Header.Raw(CIString("Content-Type"), "application/json"),
          Header.Raw(CIString("X-AHC-CSRF"), "1"))
      app.run(req).flatMap { response =>
        response.as[String].flatMap { raw =>
          IO.fromEither(if response.status.isSuccess then decode[A](raw).map(Right(_))
                        else decode[CommandError](raw).map(Left(_)))
        }
      }

    def invite(from: User, to: User): IO[Invitation] =
      social.acquaint(from.actor, AcquaintRequest(to.id, key())).map(ok)
    def respond(to: User, from: User): IO[Either[CommandError, Relations]] =
      social.respond(to.actor, RespondRequest(from.id, InvitationSubject.Acquaint, true))
    def befriend(from: User, to: User): IO[ConversationId] =
      invite(from, to) *> respond(to, from).map(result => ok(result).friends.head.conversation)
    def create(by: User): IO[Circle] =
      social.createCircle(by.actor, CircleCreateRequest(name, key())).map(ok)
    def join(who: User, circle: Circle): IO[Circle] =
      social.respondCircle(who.actor, CircleRespondRequest(circle.id, true)).map(ok)
    def status(who: User): IO[SelfStatus] =
      world.selfStatus(who.id).map(_.getOrElse(fail(s"$who has no in-world status")))
    def storedCircle(who: User, circle: Circle): IO[Circle] =
      social.relations(who.actor).map(_.circles.find(_.id == circle.id).getOrElse(fail("circle missing in database")))
    def openAgent(who: User): IO[(AgentToken, AgentGate)] =
      for
        code <- identityApi.issuePairingCode(who.actor)
        credential <- identityApi.pair(PairRequest(code.code)).map(ok)
        _ <- gateway.setDelegation(who.id, ActorKind.Agent)
        _ <- auth.authenticate((None, Some(credential.token))).map(ok)
        gate <- gateway.gate(who.id)
      yield (credential.token, gate)

    // This separate conversation supplies a real, ordered Posted marker to the observed pages.
    def marker(users: List[User]): IO[Marker] =
      val id = UUID.randomUUID()
      val at = start.instant.atOffset(ZoneOffset.UTC)
      for
        room <- chat.createConversation(ConversationCategory.Circle)
        _ <- (sql"""INSERT INTO circles
                      (id,conversation_id,creator_id,center_x,center_y,name,phase,openness,created_at)
                    VALUES ($id,${room.value},${users.head.id.value},${origin.x},${origin.y},'frame marker','settled','closed',$at)"""
                .update.run *>
              users.traverse_ { who =>
                sql"INSERT INTO circle_members (circle_id,account_id,joined_at) VALUES ($id,${who.id.value},$at)".update.run
              }).transact(xa)
      yield Marker(chat, room)

    def advance(seconds: Int, pages: List[Page] = Nil): IO[Unit] =
      (0 until seconds by 20).toList.traverse_ { elapsed =>
        clock.updateAndGet(_.plusSeconds(math.min(20, seconds - elapsed).toLong))
          .flatMap(at => pages.parTraverse_(_.pongAt(at)))
      }

  private def runtime(
      ports: EventBus => (SocialEvents, ChatEvents) = bus => (EventBus.social(bus), EventBus.chat(bus))
  ): Resource[IO, Runtime] =
    for
      xa <- database
      clock <- Resource.eval(Ref.of[IO, Timestamp](start))
      world <- Resource.eval(WorldApi.live(map, xa, clock.get))
      bus <- EventBus.live
      gateway <- Gateway.live(world, timing, clock.get, bus)
      ready <- Resource.eval(Deferred[IO, ConversationAccess])
      access = new ConversationAccess:
        def check(actor: Actor, room: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
          ready.get.flatMap(_.check(actor, room, mode))
        def charge(actor: Actor, room: ConversationId): IO[Either[CommandError, Unit]] =
          ready.get.flatMap(_.charge(actor, room))
        override private[ahc] def chargeWithNotification(actor: Actor, room: ConversationId): IO[Either[CommandError, IO[Unit]]] =
          ready.get.flatMap(_.chargeWithNotification(actor, room))
        def posted(room: ConversationId, author: AccountId, at: Timestamp): IO[Unit] =
          ready.get.flatMap(_.posted(room, author, at))
        def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] =
          ready.get.flatMap(_.readable(actor))
        def audience(room: ConversationId): IO[List[AccountId]] =
          ready.get.flatMap(_.audience(room))
      (socialEvents, chatEvents) = ports(bus)
      chat = ChatApi.live(xa, access, clock.get, chatEvents)
      social <- Resource.eval(SocialApi.live(xa, chat, world, clock.get, socialEvents))
      _ <- Resource.eval(ready.complete(social.access))
      identityApi = IdentityApi.live(xa)
      auth = Auth.live(identityApi, gateway)
      builder <- Resource.eval(WebSocketBuilder2[IO])
      app = ApiRouter.httpApp(auth, identityApi, ProfileApi.live(xa), world, gateway, chat, social,
        AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
    yield Runtime(xa, clock, world, gateway, bus, chat, social, identityApi, auth, app)

  private case class Page(who: User, ready: ServerFrame.Welcome,
      incoming: Queue[IO, Either[Throwable, ServerFrame]], pongs: Queue[IO, Timestamp]):
    private def frames: Stream[IO, ServerFrame] = Stream.repeatEval(incoming.take.flatMap(IO.fromEither))
    def next[A](label: String)(select: PartialFunction[ServerFrame, A]): IO[A] =
      await(s"$who $label")(frames.collect(select).take(1).compile.lastOrError)
    def before(marker: Message): IO[List[ServerFrame]] =
      await(s"$who marker seq ${marker.seq.value}")(frames.takeWhile {
        case ServerFrame.Relay(Event.Chat(ChatEvent.Posted(message, _))) => message != marker
        case _ => true
      }.compile.toList)
    def pongAt(at: Timestamp): IO[Unit] =
      await(s"$who Pong at $at")(Stream.repeatEval(pongs.take).filter(_ == at).take(1).compile.drain)

  private case class Marker(chat: ChatApi, room: ConversationId):
    def observe(pages: List[Page]): IO[List[List[ServerFrame]]] =
      chat.postSystem(room, body("frame marker")).flatMap(marker => pages.parTraverse(_.before(marker)))

  private def page(r: Runtime, who: User): Resource[IO, Page] =
    for
      session <- r.gateway.session(who.id)
      (send, receive) = session
      incoming <- Resource.eval(Queue.unbounded[IO, Either[Throwable, ServerFrame]])
      pongs <- Resource.eval(Queue.unbounded[IO, Timestamp])
      pump = send.evalMap {
        case ping: WebSocketFrame.Ping =>
          r.clock.get.flatMap(at =>
            Stream.emit(WebSocketFrame.Pong(ping.data): WebSocketFrame).through(receive).compile.drain *> pongs.offer(at))
        case frame: WebSocketFrame.Text => IO.fromEither(decode[ServerFrame](frame.str)).flatMap(f => incoming.offer(Right(f)))
        case close: WebSocketFrame.Close =>
          IO.raiseError(new AssertionError(s"$who WebSocket closed with code ${close.closeCode}"))
        case _ => IO.unit
      }.compile.drain.handleErrorWith(error => incoming.offer(Left(error)))
      _ <- Resource.make(pump.start)(_.cancel)
      ready <- Resource.eval(await(s"$who Welcome")(incoming.take.flatMap(IO.fromEither).map {
        case welcome: ServerFrame.Welcome => welcome
        case other => fail(s"expected Welcome, got $other")
      }))
    yield Page(who, ready, incoming, pongs)

  private def pages(r: Runtime, users: List[User]): Resource[IO, List[Page]] =
    users.traverse(page(r, _))
  private def relays(frames: List[ServerFrame]): List[Event] = frames.collect {
    case ServerFrame.Relay(event) => event
  }
  private def statuses(frames: List[ServerFrame]): List[SelfStatus] = frames.collect {
    case ServerFrame.Status(status) => status
  }
  private def posted(message: Message, users: List[User]): Event =
    Event.Chat(ChatEvent.Posted(message, users.map(_.id).distinct.sortBy(_.value.toString)))
  private def circleUpdates(events: List[Event]): List[Circle] = events.collect {
    case Event.Social(SocialEvent.CircleChanged(circle)) => circle
  }
  private def invitations(events: List[Event]): List[Invitation] = events.collect {
    case Event.Social(SocialEvent.InvitationSent(invitation)) => invitation
  }
  private def chatRelays(events: List[Event]): List[ChatEvent.Posted] = events.collect {
    case Event.Chat(event: ChatEvent.Posted) => event
  }
  private val acqPath = "social/friend/acquaint"
  private val circlePath = "social/circle/create"

  test("E6–E8 acquaintance, acceptance and idempotent private chat reach only both friends' world pages") {
    runtime().use { r =>
      for
        a <- r.user(1)
        b <- r.user(2, inside)
        c <- r.user(3, far)
        marker <- r.marker(List(a, b, c))
        _ <- pages(r, List(a, b, b, c)).use { tabs =>
          for
            _ <- marker.observe(tabs)
            invite <- r.invite(a, b)
            e6 <- marker.observe(tabs).map(_.map(relays))
            replies <- r.respond(b, a).map(ok)
            room = replies.friends.head.conversation
            history <- r.chat.history(a.actor, room, None, 10).map(ok)
            e7 <- marker.observe(tabs).map(_.map(relays))
            request = SendRequest(room, body("hello"), key())
            message <- r.chat.send(a.actor, request).map(ok)
            replay <- r.chat.send(a.actor, request).map(ok)
            e8 <- marker.observe(tabs).map(_.map(relays))
          yield
            assertEquals(tabs.map(_.ready.role), List(TabRole.Pilot, TabRole.Pilot, TabRole.Occupied, TabRole.Pilot))
            assertEquals(e6, List.fill(3)(List(Event.Social(SocialEvent.InvitationSent(invite)))) :+ Nil)
            assertEquals(history.map(_.author), List(Author.System))
            val closed = Event.Social(SocialEvent.InvitationClosed(invite, true))
            val changed = Event.Social(SocialEvent.FriendshipChanged(a.id, b.id))
            assertEquals(e7, List.fill(3)(List(posted(history.head, List(a, b)), closed, changed)) :+ Nil)
            assertEquals(message.author, Author.Player(a.id, ActorKind.Human))
            assertEquals(replay, message)
            assertEquals(e8, List.fill(3)(List(posted(message, List(a, b)))) :+ Nil)
        }
      yield ()
    }
  }

  test("E9 both Monitor pages receive the Human message and Agent-authenticated reply") {
    runtime().use { r =>
      for
        a <- r.user(1)
        b <- r.user(2, inside)
        marker <- r.marker(List(a, b))
        _ <- pages(r, List(a, b, b)).use { tabs =>
          for
            room <- r.befriend(a, b)
            opened <- r.openAgent(b)
            (token, gate) = opened
            _ <- tabs.tail.parTraverse_(_.next("Monitor role") { case ServerFrame.RoleChanged(TabRole.Monitor) => () })
            _ <- marker.observe(tabs)
            fromHuman <- r.post[Message]("chat/send", a.cookie, SendRequest(room, body("Human message"), key()).asJson).map(ok)
            bearer = Header.Raw(CIString("Authorization"), s"Bearer ${token.value}")
            fromAgent <- r.post[Message]("chat/send", bearer, SendRequest(room, body("Agent reply"), key()).asJson).map(ok)
            seen <- marker.observe(tabs).map(_.map(relays))
          yield
            assertEquals(gate.blockers, List.empty[Blocker])
            assertEquals(gate.presence.worldPages, 2)
            assertEquals(fromHuman.author, Author.Player(a.id, ActorKind.Human))
            assertEquals(fromAgent.author, Author.Player(b.id, ActorKind.Agent))
            assertEquals(seen, List.fill(3)(List(posted(fromHuman, List(a, b)), posted(fromAgent, List(a, b)))))
        }
      yield ()
    }
  }

  test("E10–E11 Proposed, Forming and Settled reach members and viewers; circle chat stays with members") {
    runtime().use { r =>
      for
        a <- r.user(1)
        b <- r.user(2, inside)
        c <- r.user(3, inside)
        d <- r.user(4, viewer)
        e <- r.user(5, far)
        users = List(a, b, c, d, e)
        marker <- r.marker(users)
        _ <- pages(r, users).use { tabs =>
          for
            _ <- marker.observe(tabs)
            proposed <- r.create(a)
            e10 <- marker.observe(tabs).map(_.map(relays))
            forming <- r.join(b, proposed)
            formingInDb <- r.storedCircle(a, proposed)
            joinedMessage <- r.chat.history(a.actor, proposed.conversation, None, 1).map(history => ok(history).head)
            firstChange <- marker.observe(tabs).map(_.map(relays))
            _ <- r.join(c, proposed) *> marker.observe(tabs)
            _ <- r.advance(rules.formingSec, tabs) *> r.social.sweepCircles *> r.social.sweepCircles
            settled <- r.storedCircle(a, proposed)
            settledMessage <- r.chat.history(a.actor, proposed.conversation, None, 1).map(history => ok(history).head)
            lastChange <- marker.observe(tabs).map(_.map(relays))
          yield
            assertEquals(proposed.phase, CirclePhase.Proposed(start.plusSeconds(rules.inviteTtlSec.toLong)))
            assertEquals(e10.map(circleUpdates), List.fill(4)(List(proposed)) :+ Nil)
            val inviteB = Invitation(a.id, b.id, InvitationSubject.ToCircle(proposed.id),
              start.plusSeconds(rules.inviteTtlSec.toLong))
            val inviteC = inviteB.copy(to = c.id)
            assertEquals(e10.map(invitations).map(_.toSet), List(Set(inviteB, inviteC), Set(inviteB), Set(inviteC), Set.empty, Set.empty))
            assertEquals(e10.last, Nil)
            assertEquals(forming.phase, CirclePhase.Forming(start.plusSeconds(rules.formingSec.toLong)))
            assertEquals(formingInDb, forming)
            assertEquals(firstChange.map(circleUpdates), List.fill(4)(List(formingInDb)) :+ Nil)
            assertEquals(joinedMessage.author, Author.System)
            val joined = ChatEvent.Posted(joinedMessage, List(a.id, b.id))
            assertEquals(firstChange.map(chatRelays), List(List(joined), List(joined), Nil, Nil, Nil))
            assertEquals(settled.phase, CirclePhase.Settled(Openness.Closed))
            assertEquals(lastChange.map(circleUpdates), List.fill(4)(List(settled)) :+ Nil)
            assertEquals(settledMessage.author, Author.System)
            val announcement = ChatEvent.Posted(settledMessage, List(a.id, b.id, c.id))
            assertEquals(lastChange.map(chatRelays), List.fill(3)(List(announcement)) ++ List(Nil, Nil))
            assertEquals(lastChange.last, Nil)
        }
      yield ()
    }
  }

  private def expectDebit[A](r: Runtime, who: User, tabs: List[Page], marker: Marker, fee: Double)(run: IO[A]): IO[A] =
    for
      before <- r.status(who)
      result <- run
      received <- await(s"Status on every page after the $fee MP debit", 1.second) {
        tabs.parTraverse(_.next("Status") { case ServerFrame.Status(status) => status })
      }
      delivered <- r.status(who)
      extra <- marker.observe(tabs)
    yield
      assertEquals(received.map(_.mp), List.fill(tabs.size)(delivered.mp))
      // The controlled clock did not advance, so the permitted regeneration is zero.
      assertEqualsDouble(before.mp.value - delivered.mp.value, fee, 1e-9)
      assert(extra.forall(statuses(_).isEmpty), "one Status per page and debit")
      result

  test("E12 acquaintance, circle creation and chat each send one current Status to every payer page within one second".tag(Load)) {
    runtime().use { r =>
      for
        a <- r.user(1)
        b <- r.user(2, inside)
        marker <- r.marker(List(a, b))
        _ <- pages(r, List(a, a, b)).use { tabs =>
          val payer = tabs.take(2)
          for
            _ <- marker.observe(tabs)
            _ <- expectDebit(r, a, payer, marker, 8) {
              r.post[Invitation](acqPath, a.cookie, AcquaintRequest(b.id, key()).asJson).map(ok)
            }
            accepted <- r.respond(b, a).map(ok)
            room = accepted.friends.head.conversation
            _ <- expectDebit(r, a, payer, marker, 15) {
              r.post[Circle](circlePath, a.cookie, CircleCreateRequest(name, key()).asJson).map(ok)
            }
            _ <- expectDebit(r, a, payer, marker, 1) {
              r.post[Message]("chat/send", a.cookie, SendRequest(room, body("charged"), key()).asJson).map(ok)
            }
          yield ()
        }
      yield ()
    }
  }

  test("E12 a rolled-back message insert publishes its debit only after the conversation transaction releases its lock") {
    for
      inspect <- Ref.of[IO, IO[Unit]](IO.unit)
      lockResults <- Ref.of[IO, List[Either[Throwable, UUID]]](Nil)
      ports = (bus: EventBus) =>
        val forward = EventBus.social(bus)
        val checked = new SocialEvents:
          def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit] = forward.publish(audience, event)
          def selfChanged(account: AccountId): IO[Unit] = inspect.get.flatten *> forward.selfChanged(account)
        (checked, EventBus.chat(bus))
      _ <- runtime(ports).use { r =>
        for
          a <- r.user(1)
          b <- r.user(2, inside)
          marker <- r.marker(List(a, b))
          _ <- pages(r, List(a, a, b)).use { tabs =>
            for
              room <- r.befriend(a, b)
              _ <- marker.observe(tabs)
              historyBefore <- r.chat.history(a.actor, room, None, 10).map(ok)
              before <- r.status(a)
              _ <- sql"""ALTER TABLE messages ADD CONSTRAINT relay_reject_test_body
                          CHECK (body <> 'force message rollback')""".update.run.transact(r.xa)
              // ChatTables.append locks this row before the debit. A separate connection
              // can obtain the same lock without waiting only after that transaction ends.
              probe = sql"SELECT id FROM conversations WHERE id = ${room.value} FOR UPDATE NOWAIT"
                .query[UUID].unique.transact(r.xa).attempt.flatMap(result => lockResults.update(_ :+ result))
              _ <- inspect.set(probe)
              failed <- r.chat.send(a.actor, SendRequest(room, body("force message rollback"), key())).attempt
              frames <- marker.observe(tabs)
              inspected <- lockResults.get
              historyAfter <- r.chat.history(a.actor, room, None, 10).map(ok)
              after <- r.status(a)
            yield
              assertEquals(failed.swap.toOption.collect { case sqlError: SQLException => sqlError.getSQLState }, Some("23514"))
              assertEquals(inspected, List(Right(room.value)))
              assertEquals(historyAfter, historyBefore)
              assertEqualsDouble(before.mp.value - after.mp.value, 1.0, 1e-9)
              assertEquals(frames.map(statuses), List(List(after), List(after), Nil))
              assertEquals(frames.map(relays), List(Nil, Nil, Nil))
          }
        yield ()
      }
    yield ()
  }

  test("E13 insufficient MP and an offline sender leave pages without Status or social changes") {
    runtime().use { r =>
      for
        a <- r.user(1, mp = Mp(14))
        b <- r.user(2, inside)
        marker <- r.marker(List(a, b))
        _ <- pages(r, List(a, a, b)).use { tabs =>
          for
            _ <- marker.observe(tabs)
            low <- r.post[Circle](circlePath, a.cookie, CircleCreateRequest(name, key()).asJson)
            lowFrames <- marker.observe(tabs)
            _ <- r.gateway.setDelegation(a.id, ActorKind.Agent)
            _ <- marker.observe(tabs)
            absent <- r.world.selfStatus(a.id)
            offline <- r.post[Invitation](acqPath, a.cookie, AcquaintRequest(b.id, key()).asJson)
            offlineFrames <- marker.observe(tabs)
          yield
            assertEquals(low, Left(CommandError.NotEnoughMp(Mp(15), Mp(14))))
            assertEquals(absent, None)
            assertEquals(offline, Left(CommandError.Conflict("notInWorld")))
            (lowFrames ++ offlineFrames).foreach { frames =>
              assertEquals(statuses(frames), Nil)
              assertEquals(relays(frames), Nil)
            }
        }
      yield ()
    }
  }

  test("E14 opening Agent control enters the world and Agent timeout relays the subsequent departure") {
    runtime().use { r =>
      r.user(1).flatMap { a =>
        r.gateway.setDelegation(a.id, ActorKind.Agent) *> page(r, a).use { tab =>
          def control = tab.next("ControlChanged") {
            case ServerFrame.Relay(Event.World(WorldEvent.ControlChanged(account, controller))) if account == a.id => controller
          }
          for
            open <- r.openAgent(a).map(_._2)
            entered <- control
            _ <- r.advance(rules.agentTimeoutSec, List(tab))
            departed <- control
            current <- r.world.selfStatus(a.id)
          yield
            assertEquals(tab.ready.role, TabRole.Monitor)
            assertEquals(open.blockers, List.empty[Blocker])
            assertEquals(entered, Some(Controller.Agent(rules.hpMax)))
            assertEquals(departed, None)
            assertEquals(current, None)
        }
      }
    }
  }

  test("E15 GateChanged uses the dedicated page frame and still reaches the bus after the last page expires") {
    runtime().use { r =>
      for
        a <- r.user(1)
        marker <- r.marker(List(a))
        _ <- r.bus.subscribe(a.id).use { events =>
          def nextGate(label: String)(select: AgentGate => Boolean): IO[AgentGate] =
            await(label)(events.collect {
              case Event.World(WorldEvent.GateChanged(account, gate)) if account == a.id && select(gate) => gate
            }.take(1).compile.lastOrError)
          for
            _ <- page(r, a).use { tab =>
              for
                _ <- marker.observe(List(tab))
                open <- r.openAgent(a).map(_._2)
                seen <- marker.observe(List(tab)).map(_.head)
                onBus <- nextGate("open gate on account bus")(_.blockers.isEmpty)
              yield
                assertEquals(onBus, open)
                assert(seen.contains(ServerFrame.GateChanged(open)))
                assert(!relays(seen).exists {
                  case Event.World(_: WorldEvent.GateChanged) => true
                  case _ => false
                })
            }
            grace <- r.gateway.gate(a.id)
            _ <- r.advance(rules.presenceGraceSec)
            expired <- nextGate("NoWorldPage on account bus")(_.blockers.contains(Blocker.NoWorldPage))
          yield
            assertEquals(grace.presence.worldPages, 0)
            assertEquals(grace.presence.browserGraceUntil, Some(start.plusSeconds(rules.presenceGraceSec.toLong)))
            assertEquals(grace.blockers, List.empty[Blocker])
            assertEquals(expired.presence.worldPages, 0)
        }
      yield ()
    }
  }

  private case class Persisted(
      friends: List[(UUID, UUID, String, OffsetDateTime)],
      invitations: List[(UUID, UUID, String, OffsetDateTime)],
      circles: List[(UUID, Int, Int, String, String)],
      members: List[UUID],
      rooms: List[String],
      messages: List[(String, Long, Option[UUID], String, String, OffsetDateTime)],
      balance: Mp
  )

  private def exerciseCommands(r: Runtime): IO[Persisted] =
    for
      a <- r.user(1)
      b <- r.user(2, inside)
      snapshot <- pages(r, List(a, b)).use { _ =>
        for
          room <- r.befriend(a, b)
          message <- r.chat.send(a.actor, SendRequest(room, body("stored with or without events"), key())).map(ok)
          circle <- r.create(a)
          state <- (for
            friends <- sql"SELECT a,b,tier,expires_at FROM friendships ORDER BY a,b"
              .query[(UUID, UUID, String, OffsetDateTime)].to[List]
            invites <- sql"SELECT from_id,to_id,subject,expires_at FROM invitations ORDER BY from_id,to_id"
              .query[(UUID, UUID, String, OffsetDateTime)].to[List]
            circles <- sql"SELECT creator_id,center_x,center_y,name,phase FROM circles ORDER BY name"
              .query[(UUID, Int, Int, String, String)].to[List]
            members <- sql"SELECT account_id FROM circle_members ORDER BY account_id".query[UUID].to[List]
            rooms <- sql"SELECT kind FROM conversations ORDER BY kind".query[String].to[List]
            messages <- sql"""SELECT c.kind,m.seq,m.author_id,m.author_kind,m.body,m.sent_at
                             FROM messages m JOIN conversations c ON c.id=m.conversation_id ORDER BY c.kind,m.seq"""
              .query[(String, Long, Option[UUID], String, String, OffsetDateTime)].to[List]
          yield (friends, invites, circles, members, rooms, messages)).transact(r.xa)
          balance <- r.status(a).map(_.mp)
        yield
          assertEquals(message.author, Author.Player(a.id, ActorKind.Human))
          assertEquals(circle.creator, a.id)
          assertEquals(state._1.size, 1)
          assertEquals(state._2.map(_._3), List("circle"))
          assertEquals(state._5, List("circle", "direct"))
          assertEquals(state._6.map(_._4), List("system", "system", "human"))
          Persisted(state._1, state._2, state._3, state._4, state._5, state._6, balance)
      }
    yield snapshot

  test("E16 throwing social and chat publication ports leave command results and database state intact") {
    val socialCalls = new AtomicInteger
    val debitCalls = new AtomicInteger
    val chatCalls = new AtomicInteger
    val brokenSocial = new SocialEvents:
      def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit] =
        socialCalls.incrementAndGet()
        throw new IllegalStateException("test social publication failure")
      def selfChanged(account: AccountId): IO[Unit] = IO.defer {
        debitCalls.incrementAndGet()
        IO.raiseError(new IllegalStateException("test status publication failure"))
      }
    val brokenChat = new ChatEvents:
      def posted(message: Message, audience: List[AccountId]): IO[Unit] = IO.defer {
        chatCalls.incrementAndGet()
        IO.raiseError(new IllegalStateException("test chat publication failure"))
      }

    for
      baseline <- runtime(_ => (SocialEvents.noop, ChatEvents.noop)).use(exerciseCommands)
      failing <- runtime(_ => (brokenSocial, brokenChat)).use(exerciseCommands)
    yield
      assertEquals(failing, baseline)
      assertEquals(socialCalls.get(), 5)
      assertEquals(debitCalls.get(), 3)
      assertEquals(chatCalls.get(), 3)
  }

  test("E17 concurrent responses to the same invitation publish only the committed outcome") {
    runtime().use { r =>
      for
        a <- r.user(1)
        b <- r.user(2, inside)
        marker <- r.marker(List(a, b))
        _ <- pages(r, List(a, b)).use { tabs =>
          for
            invite <- r.invite(a, b)
            _ <- marker.observe(tabs)
            barrier <- CyclicBarrier[IO](2)
            replies <- List.fill(2)(barrier.await *> r.respond(b, a)).parSequence
            winner = replies.flatMap(_.toOption)
            room <- IO(winner.headOption.flatMap(_.friends.headOption).getOrElse(fail("no committed friendship")).conversation)
            history <- r.chat.history(a.actor, room, None, 10).map(ok)
            seen <- marker.observe(tabs).map(_.map(relays))
          yield
            assertEquals(winner.size, 1)
            assertEquals(replies.flatMap(_.swap.toOption), List(CommandError.NotFound("invitation")))
            assertEquals(history.map(_.author), List(Author.System))
            val expected = List(posted(history.head, List(a, b)),
              Event.Social(SocialEvent.InvitationClosed(invite, true)), Event.Social(SocialEvent.FriendshipChanged(a.id, b.id)))
            assertEquals(seen, List.fill(2)(expected))
        }
      yield ()
    }
  }

  test("E18 ten concurrent senders deliver all 200 increasing circle sequences to all ten open pages with zero drops") {
    runtime().use { r =>
      for
        members <- (1 to 10).toList.traverse(r.user(_))
        _ <- pages(r, members).use { tabs =>
          for
            circle <- r.create(members.head)
            _ <- members.tail.traverse_(r.join(_, circle))
            _ <- r.advance(rules.formingSec, tabs) *> r.social.sweepCircles
            marker = Marker(r.chat, circle.conversation)
            beginning <- r.chat.postSystem(circle.conversation, body("begin throughput observation"))
            _ <- tabs.parTraverse_(_.before(beginning))
            startSeq = beginning.seq.value + 1L
            barrier <- CyclicBarrier[IO](members.size)
            sent <- members.parTraverse { member =>
              barrier.await *> (1 to 20).toList.traverse { number =>
                val request = SendRequest(circle.conversation, body(s"$member message $number"), key())
                r.chat.send(member.actor, request).map(ok)
              }
            }.map(_.flatten)
            allFrames <- marker.observe(tabs)
            gates <- members.traverse(member => r.gateway.gate(member.id))
            drops <- r.bus.dropped
          yield
            val sequence = (startSeq until startSeq + 200L).toList
            val expected = sent.sortBy(_.seq.value).map(posted(_, members))
            assertEquals(sent.map(_.seq.value).sorted, sequence)
            allFrames.foreach { frames =>
              assertEquals(relays(frames), expected)
              assertEquals(chatRelays(relays(frames)).map(_.message.seq.value), sequence)
            }
            assertEquals(gates.map(_.presence.worldPages), List.fill(10)(1))
            assertEquals(drops, 0L)
        }
      yield ()
    }
  }
