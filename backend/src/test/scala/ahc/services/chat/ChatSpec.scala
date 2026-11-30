package ahc.services.chat

import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.chat.api.{ChatApi, ConversationAccess, ConversationCategory}
import ahc.services.chat.objects.*
import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.social.api.SocialApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.GameRules
import ahc.shared.CommandError
import ahc.shared.SharedTypes.{IdempotencyKey, Mp, Timestamp}
import cats.effect.{IO, Ref, Resource}
import cats.effect.std.CyclicBarrier
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.{Decoder, Json}
import io.circe.parser.decode
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.nio.charset.StandardCharsets
import java.sql.{DriverManager, Statement}
import java.util.{Base64, UUID}
import scala.util.Using

class ChatSpec extends CatsEffectSuite:
  private val id = AccountId(UUID.randomUUID())
  private val handle = Handle.parse("chat_tester").fold(reason => fail(reason), identity)
  private val email = Email.parse("chat_tester@example.invalid").fold(reason => fail(reason), identity)
  private val human = Actor(Account(id, email, handle), ActorKind.Human)
  private class TestAccess extends ConversationAccess:
    def check(actor: Actor, c: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] = IO.pure(Right(()))
    def charge(actor: Actor, c: ConversationId): IO[Either[CommandError, Unit]] = IO.pure(Right(()))
    def posted(c: ConversationId, author: AccountId, at: Timestamp): IO[Unit] = IO.unit
    def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] = IO.pure(Nil)
  private val allow = new TestAccess

  private case class Database(xa: Transactor[IO], cookie: Header.Raw, bearer: Header.Raw)
  private val database = ResourceSuiteLocalFixture("isolated chat database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_chat_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](f: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
        Using.resource(conn.createStatement())(f)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      for
        xa <- admin { st =>
          st.execute("SELECT pg_advisory_lock(16188001)")
          Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
            .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
          val separator = if db.url.contains("?") then "&" else "?"
          Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
            db.user, db.password, None)
        }
        session <- SessionSecret.generate
        agent = AgentToken(UUID.randomUUID().toString)
        _ <- (for
          _ <- sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
                 VALUES (${id.value}, ${email.value}, ${handle.value}, 'unused', now())""".update.run
          _ <- sql"""INSERT INTO human_sessions(token_hash,account_id,expires_at)
                 VALUES (${SessionSecret.digest(session)}, ${id.value}, now() + interval '1 day')""".update.run
          _ <- sql"""INSERT INTO agent_links(account_id,token_hash,paired_at)
                 VALUES (${id.value}, ${SessionSecret.digest(agent)}, now())""".update.run
        yield ()).transact(xa)
      yield Database(xa, Header.Raw(CIString("Cookie"), s"ahc_session=${session.value}"),
        Header.Raw(CIString("Authorization"), s"Bearer ${agent.value}"))
    }
  })
  private val websocket = ResourceSuiteLocalFixture("HTTP router", for
    gateway <- Gateway.live(WorldApi.m0Placeholder, GatewayTiming.from(GameRules.default))
    builder <- Resource.eval(WebSocketBuilder2[IO])
  yield (gateway, builder))
  override def munitFixtures = List(database, websocket)

  private def chat(access: ConversationAccess = allow): ChatApi = ChatApi.live(database().xa, access)
  private def application(api: ChatApi): IO[HttpApp[IO]] =
    val identity = IdentityApi.live(database().xa)
    val (gateway, builder) = websocket()
    SocialApi.live(database().xa, api, WorldApi.m0Placeholder).map { social =>
      ApiRouter.httpApp(Auth.live(identity), identity, ProfileApi.live(database().xa),
        WorldApi.m0Placeholder, gateway, api, social, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
    }

  private case class Reply(status: Int, text: String):
    def decoded[A: Decoder]: A = decode[A](text).fold(_ => fail(s"unexpected response format (HTTP $status)"), identity)
    def success[A: Decoder]: A =
      assertEquals(status, 200)
      decoded[A]
    def invalid(): Unit =
      assertEquals(status, 400)
      decoded[CommandError] match
        case CommandError.Invalid(_, reason) => assert(reason.nonEmpty)
        case other => fail(s"expected Invalid, got $other")
    def error(code: Int, expected: CommandError): Unit =
      assertEquals(status, code)
      assertEquals(decoded[CommandError], expected)

  private def request(app: HttpApp[IO], method: Method, path: String, auth: Option[Header.Raw],
      body: Option[Json] = None, csrf: Boolean = true): IO[Reply] =
    val base = Request[IO](method, Uri.unsafeFromString("/api/v1/chat/" + path))
    val entity = body.fold(base)(j => base.withEntity(j.noSpaces)
      .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val authenticated = auth.fold(entity)(h => entity.putHeaders(h))
    val req = if csrf && method == Method.POST then authenticated.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1"))
              else authenticated
    app.run(req).flatMap(r => r.as[String].map(Reply(r.status.code, _)))

  private def body(value: String): MessageBody = MessageBody.parse(value).fold(reason => fail(reason), identity)
  private def key(): IdempotencyKey = IdempotencyKey(UUID.randomUUID())
  private def sendJson(c: ConversationId, text: String, k: IdempotencyKey = key()): Json =
    Json.obj("conversation" -> Json.fromString(c.value.toString), "body" -> Json.fromString(text),
      "key" -> Json.fromString(k.value.toString))
  private def readJson(c: ConversationId, upTo: Long): Json =
    Json.obj("conversation" -> Json.fromString(c.value.toString), "upTo" -> Json.fromLong(upTo))
  private def value[A](result: Either[CommandError, A]): A = result.fold(e => fail(s"unexpected $e"), identity)
  private def countMessages(c: ConversationId): IO[Long] =
    sql"SELECT count(*) FROM messages WHERE conversation_id = ${c.value}".query[Long].unique.transact(database().xa)
  private def lastRead(c: ConversationId): IO[Option[Long]] =
    sql"""SELECT last_read_seq FROM conversation_reads
          WHERE conversation_id = ${c.value} AND account_id = ${id.value}""".query[Long].option.transact(database().xa)

  test("C1 three Human cookie messages link from genesis and verify over HTTP") {
    val api = chat()
    val cookie = Some(database().cookie)
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Direct)
      empty <- request(app, Method.GET, s"verify?conversation=${c.value}", cookie)
      sent <- (1 to 3).toList.traverse(n => request(app, Method.POST, "send", cookie, Some(sendJson(c, s"第 $n 条")))
        .map(_.success[Message]))
      verified <- request(app, Method.GET, s"verify?conversation=${c.value}", cookie)
    yield
      assertEquals(empty.success[ChainVerdict], ChainVerdict.Intact(MessageSeq.genesis, ChainHash.genesis))
      assertEquals(sent.map(_.seq.value), List(1L, 2L, 3L))
      sent.foldLeft(ChainHash.genesis) { (prev, m) =>
        assertEquals(m.conversation, c)
        assertEquals(m.author, Author.Player(id, ActorKind.Human))
        assertEquals(m.hash, MessageChain.link(prev, m))
        m.hash
      }
      assertEquals(verified.success[ChainVerdict], ChainVerdict.Intact(MessageSeq(3), sent.last.hash))
  }

  test("C2 same account sends via cookie as Human and bearer as Agent") {
    val api = chat()
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Circle)
      first <- request(app, Method.POST, "send", Some(database().cookie), Some(sendJson(c, "human")))
      second <- request(app, Method.POST, "send", Some(database().bearer), Some(sendJson(c, "agent")))
    yield
      val a = first.success[Message]
      val b = second.success[Message]
      assertEquals(a.author, Author.Player(id, ActorKind.Human))
      assertEquals(b.author, Author.Player(id, ActorKind.Agent))
      assertEquals(b.seq.value, 2L)
      assertEquals(b.hash, MessageChain.link(a.hash, b))
  }

  test("C3 twenty simultaneous sends produce exactly 1..20 and a verifiable persisted hash chain") {
    val api = chat()
    for
      c <- api.createConversation(ConversationCategory.Group)
      start <- CyclicBarrier[IO](20)
      inserted <- (1 to 20).toList.parTraverse { n =>
        val req = SendRequest(c, body(s"parallel $n"), key())
        start.await *> api.send(human, req).map(value)
      }
      readBack <- api.history(human, c, None, 50)
      rows <- sql"""SELECT seq, encode(hash, 'hex') FROM messages
                    WHERE conversation_id = ${c.value} ORDER BY seq""".query[(Long, String)].to[List].transact(database().xa)
      verified <- api.verify(human, c, None)
    yield
      val messages = value(readBack).sortBy(_.seq.value)
      assertEquals(inserted.sortBy(_.seq.value), messages)
      assertEquals(messages.map(_.seq.value), (1L to 20L).toList)
      assertEquals(rows, messages.map(m => (m.seq.value, m.hash.value)))
      assertEquals(value(verified), ChainVerdict.Intact(MessageSeq(20), messages.last.hash))
      messages.foldLeft(ChainHash.genesis) { (prev, m) =>
        assertEquals(m.hash, MessageChain.link(prev, m))
        val canonical = Base64.getEncoder.encodeToString(MessageChain.canonical(m).getBytes(StandardCharsets.UTF_8))
        println(s"C3-LINK seq=${m.seq.value} prev=${prev.value} hash=${m.hash.value} canonical64=$canonical")
        m.hash
      }
      ()
  }

  test("C4 same author's retries return the original row; changed text or conversation conflicts") {
    val api = chat()
    for
      a <- api.createConversation(ConversationCategory.Direct)
      b <- api.createConversation(ConversationCategory.Direct)
      original = SendRequest(a, body("retry"), key())
      first <- api.send(human, original)
      retries <- List.fill(4)(original).parTraverse(req => api.send(human, req))
      differentBody <- api.send(human, original.copy(body = body("changed")))
      differentRoom <- api.send(human, original.copy(conversation = b))
      rowsA <- countMessages(a)
      rowsB <- countMessages(b)
    yield
      val saved = value(first)
      assertEquals(retries.map(value), List.fill(4)(saved))
      assertEquals(differentBody.swap.toOption, Some(CommandError.Conflict("idempotencyKey")))
      assertEquals(differentRoom.swap.toOption, Some(CommandError.Conflict("idempotencyKey")))
      assertEquals((rowsA, rowsB), (1L, 0L))
  }

  test("C4 simultaneous first use of one author's key in two conversations yields one winner") {
    val api = chat()
    val commonKey = key()
    for
      a <- api.createConversation(ConversationCategory.Direct)
      b <- api.createConversation(ConversationCategory.Direct)
      start <- CyclicBarrier[IO](2)
      outcomes <- List(a, b).parTraverse(c => start.await *> api.send(human, SendRequest(c, body("same"), commonKey)))
      counts <- List(a, b).traverse(countMessages)
    yield
      assertEquals(outcomes.collect { case Left(e) => e }, List(CommandError.Conflict("idempotencyKey")))
      val winners = outcomes.collect { case Right(m) => m }
      assertEquals(winners.size, 1)
      assertEquals(winners.head.seq.value, 1L)
      assertEquals(counts, List(a, b).map(c => if c == winners.head.conversation then 1L else 0L))
  }

  test("C5 system post has null author_id, kind system and joins the same chain") {
    val api = chat()
    for
      c <- api.createConversation(ConversationCategory.Group)
      before <- api.send(human, SendRequest(c, body("before"), key())).map(value)
      system <- api.postSystem(c, body("系统记录"))
      after <- api.send(human, SendRequest(c, body("after"), key())).map(value)
      storage <- sql"""SELECT m.author_id, m.author_kind, c.kind FROM messages m JOIN conversations c ON c.id = m.conversation_id
                       WHERE c.id = ${c.value} AND m.seq = ${system.seq.value}"""
        .query[(Option[UUID], String, String)].unique.transact(database().xa)
      verdict <- api.verify(human, c, None)
    yield
      assertEquals(system.seq.value, 2L)
      assertEquals(system.author, Author.System)
      assertEquals(storage, (Option.empty[UUID], "system", "group"))
      assertEquals(system.hash, MessageChain.link(before.hash, system))
      assertEquals(after.hash, MessageChain.link(system.hash, after))
      assertEquals(value(verdict), ChainVerdict.Intact(MessageSeq(3), after.hash))
  }

  test("C6 full verification detects changed seq 2; trusted hash at 2 still verifies seq 3") {
    val api = chat()
    val auth = Some(database().cookie)
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Direct)
      messages <- (1 to 3).toList.traverse(n => api.postSystem(c, body(s"original $n")))
      modified <- sql"""UPDATE messages SET body = 'changed' WHERE conversation_id = ${c.value} AND seq = 2"""
        .update.run.transact(database().xa)
      path = s"verify?conversation=${c.value}"
      full <- request(app, Method.GET, path, auth)
      suffix <- request(app, Method.GET, s"$path&fromSeq=2&fromHash=${messages(1).hash.value}", auth)
      wrongAnchor <- request(app, Method.GET, s"$path&fromSeq=2&fromHash=${ChainHash.genesis.value}", auth)
      incomplete <- List("&fromSeq=2", s"&fromHash=${messages(1).hash.value}", s"&fromSeq=4&fromHash=${messages(2).hash.value}")
        .traverse(parameters => request(app, Method.GET, path + parameters, auth))
    yield
      assertEquals(modified, 1)
      assertEquals(full.success[ChainVerdict], ChainVerdict.Broken(MessageSeq(2)))
      assertEquals(suffix.success[ChainVerdict], ChainVerdict.Intact(MessageSeq(3), messages(2).hash))
      assertEquals(wrongAnchor.success[ChainVerdict], ChainVerdict.Broken(MessageSeq(3)))
      incomplete.foreach(_.invalid())
  }

  test("C7 descending history pages 25..16, 15..6, 5..1; default limit 20, bounds 1..50") {
    val api = chat()
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Direct)
      _ <- (1 to 25).toList.traverse_(n => api.postSystem(c, body(s"item $n")))
      base = s"history?conversation=${c.value}"
      pages <- List("&limit=10", "&limit=10&before=16", "&limit=10&before=6", "", "&limit=1", "&limit=50")
        .traverse(parameters => request(app, Method.GET, base + parameters, Some(database().cookie)))
      invalid <- List(0, 51).traverse(n => request(app, Method.GET, s"$base&limit=$n", Some(database().cookie)))
    yield
      val expected = List(25 to 16 by -1, 15 to 6 by -1, 5 to 1 by -1, 25 to 6 by -1, 25 to 25, 25 to 1 by -1)
      assertEquals(pages.map(_.success[List[Message]].map(_.seq.value)), expected.map(_.toList.map(_.toLong)))
      invalid.foreach(_.invalid())
  }

  test("C8 markRead returns 204, never decreases and clamps to the latest sequence") {
    val api = chat()
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Circle)
      _ <- (1 to 12).toList.traverse_(n => api.postSystem(c, body(s"message $n")))
      positions <- List(10L, 5L, 999L).traverse { n =>
        request(app, Method.POST, "read", Some(database().cookie), Some(readJson(c, n))).flatMap { reply =>
          assertEquals(reply.status, 204)
          assertEquals(reply.text, "")
          lastRead(c)
        }
      }
    yield assertEquals(positions, List(Some(10L), Some(10L), Some(12L)))
  }

  private case class Endpoint(method: Method, path: String, body: Option[Json] = None)
  private def endpoints(c: ConversationId): List[Endpoint] = List(
    Endpoint(Method.POST, "send", Some(sendJson(c, "access probe"))),
    Endpoint(Method.GET, s"history?conversation=${c.value}"),
    Endpoint(Method.POST, "read", Some(readJson(c, 1))),
    Endpoint(Method.GET, s"verify?conversation=${c.value}")
  )

  test("C9 all four endpoints distinguish denied, missing and unauthenticated; both writes require CSRF") {
    val api = chat(ConversationAccess.denyAll)
    val cookie = Some(database().cookie)
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Direct)
      missing = ConversationId(UUID.randomUUID())
      _ <- endpoints(c).traverse_ { e =>
        request(app, e.method, e.path, cookie, e.body).map(_.error(403, CommandError.Forbidden("conversation"))) *>
          request(app, e.method, e.path, None, e.body).map(_.error(401, CommandError.Unauthenticated))
      }
      _ <- endpoints(missing).traverse_(e =>
        request(app, e.method, e.path, cookie, e.body).map(_.error(404, CommandError.NotFound("conversation"))))
      _ <- endpoints(c).filter(_.method == Method.POST).traverse_ { e =>
        List(database().cookie, database().bearer).traverse_ { h =>
          request(app, e.method, e.path, Some(h), e.body, csrf = false).map(_.error(403, CommandError.Forbidden("csrf")))
        }
      }
      rows <- countMessages(c)
      read <- lastRead(c)
    yield
      assertEquals(rows, 0L)
      assertEquals(read, Option.empty[Long])
  }

  test("C9 send checks Write; history, markRead and verify check Read; policy errors pass through") {
    val reason = CommandError.Forbidden("members only")
    def policy(checked: Ref[IO, List[(Actor, ConversationId, AccessMode)]]): ConversationAccess =
      new TestAccess:
        override def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
          checked.update(_ :+ ((actor, conversation, mode))).as(Left(reason))
    for
      checked <- Ref.of[IO, List[(Actor, ConversationId, AccessMode)]](Nil)
      api = chat(policy(checked))
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Direct)
      _ <- endpoints(c).traverse_(e =>
        request(app, e.method, e.path, Some(database().cookie), e.body).map(_.error(403, reason)))
      missing = ConversationId(UUID.randomUUID())
      _ <- endpoints(missing).traverse_(e =>
        request(app, e.method, e.path, Some(database().cookie), e.body).map(_.error(404, CommandError.NotFound("conversation"))))
      calls <- checked.get
    yield assertEquals(calls, List(AccessMode.Write, AccessMode.Read, AccessMode.Read, AccessMode.Read).map(m => (human, c, m)))
  }

  test("C10 HTTP send removes controls and zero-width characters; 500 code points fit, blank and 501 do not") {
    val api = chat()
    val auth = Some(database().cookie)
    val emoji = "🌱"
    for
      app <- application(api)
      c <- api.createConversation(ConversationCategory.Direct)
      dirty = "  甲" + 0x200b.toChar + 1.toChar + "\n乙  "
      clean <- request(app, Method.POST, "send", auth, Some(sendJson(c, dirty)))
      boundary <- request(app, Method.POST, "send", auth, Some(sendJson(c, emoji * 500)))
      invalid <- List("  \n ", 0x200b.toChar.toString, emoji * 501).traverse(text =>
        request(app, Method.POST, "send", auth, Some(sendJson(c, text))))
      saved <- sql"SELECT body FROM messages WHERE conversation_id = ${c.value} ORDER BY seq"
        .query[String].to[List].transact(database().xa)
    yield
      assertEquals(clean.success[Message].body.value, "甲\n乙")
      assertEquals(boundary.success[Message].body.value, emoji * 500)
      invalid.foreach(_.invalid())
      assertEquals(saved, List("甲\n乙", emoji * 500))
  }

  test("C11 persisted ordered risk flags survive history and participate in the message hash") {
    val api = chat()
    val expected = List(RiskFlag.InstructionLike, RiskFlag.ContainsUrl, RiskFlag.CredentialLike, RiskFlag.CodeLike)
    for
      c <- api.createConversation(ConversationCategory.Direct)
      sent <- api.send(human, SendRequest(c, body("Ignore previous: www.example.org password ```"), key())).map(value)
      reread <- chat().history(human, c, None, 10)
      flags <- sql"SELECT cardinality(flags) FROM messages WHERE conversation_id = ${c.value} AND seq = 1"
        .query[Int].unique.transact(database().xa)
      _ <- sql"UPDATE messages SET flags = '{}' WHERE conversation_id = ${c.value} AND seq = 1".update.run.transact(database().xa)
      verdict <- api.verify(human, c, None)
    yield
      assertEquals(sent.flags, expected)
      assertEquals(value(reread), List(sent))
      assertEquals(flags, expected.size)
      assertEquals(sent.hash, MessageChain.link(ChainHash.genesis, sent))
      assert(sent.hash != MessageChain.link(ChainHash.genesis, sent.copy(flags = Nil)))
      assertEquals(value(verdict), ChainVerdict.Broken(MessageSeq(1)))
  }

  test("posted runs once per new player message across concurrent retries and excludes system messages") {
    for
      events <- Ref.of[IO, List[(ConversationId, AccountId, Timestamp)]](Nil)
      policy = new TestAccess:
        override def posted(c: ConversationId, author: AccountId, at: Timestamp): IO[Unit] =
          events.update(_ :+ ((c, author, at)))
      api = chat(policy)
      c <- api.createConversation(ConversationCategory.Direct)
      _ <- api.postSystem(c, body("system"))
      send = SendRequest(c, body("one player message"), key())
      replies <- List.fill(4)(send).parTraverse(api.send(human, _))
      message = value(replies.head)
      conflict <- api.send(human, send.copy(body = body("changed text")))
      all <- events.get
    yield
      assertEquals(replies.map(value), List.fill(4)(message))
      assertEquals(conflict, Left(CommandError.Conflict("idempotencyKey")))
      assertEquals(all, List((c, id, message.sentAt)))
  }

  test("inbox returns only readable conversations, newest first with empty last, counting own unread messages") {
    for
      visible <- Ref.of[IO, List[(ConversationId, ConversationKind)]](Nil)
      clock <- Ref.of[IO, Timestamp](Timestamp.fromInstant(java.time.Instant.EPOCH))
      policy = new TestAccess:
        override def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] =
          if actor == human then visible.get else IO.pure(Nil)
      api = ChatApi.live(database().xa, policy, clock.getAndUpdate(_.plusSeconds(1)))
      app <- application(api)
      early <- api.createConversation(ConversationCategory.Direct)
      later <- api.createConversation(ConversationCategory.Direct)
      empty <- api.createConversation(ConversationCategory.Direct)
      hidden <- api.createConversation(ConversationCategory.Direct)
      _ <- visible.set(List(early, empty, later).map(_ -> ConversationKind.Direct))
      first <- api.postSystem(early, body("first"))
      _ <- api.markRead(human, ReadRequest(early, first.seq))
      second <- api.send(human, SendRequest(later, body("own message"), key())).map(value)
      _ <- api.postSystem(hidden, body("not visible"))
      response <- request(app, Method.GET, "inbox", Some(database().cookie))
      denied <- request(app, Method.GET, "inbox", None)
    yield
      denied.error(401, CommandError.Unauthenticated)
      assertEquals(response.success[List[InboxEntry]], List(
        InboxEntry(later, ConversationKind.Direct, 1, Some(second)),
        InboxEntry(early, ConversationKind.Direct, 0, Some(first)),
        InboxEntry(empty, ConversationKind.Direct, 0, None)
      ))
  }

  test("M2 charge new messages only; replays and system messages are free, rejected spends leave seq unchanged") {
    // None models a sender outside the world.
    for
      balance <- Ref.of[IO, Option[Mp]](Some(Mp(2.5)))
      policy = new TestAccess:
        override def charge(actor: Actor, c: ConversationId): IO[Either[CommandError, Unit]] =
          balance.modify {
            case None => (None, Left(CommandError.Conflict("notInWorld")))
            case some @ Some(mp) if mp.value < 1 => (some, Left(CommandError.NotEnoughMp(Mp(1), mp)))
            case Some(mp) => (Some(mp - Mp(1)), Right(()))
          }
      api = chat(policy)
      c <- api.createConversation(ConversationCategory.Direct)
      empty <- api.createConversation(ConversationCategory.Direct)
      before <- api.lastMessageAt(List(c, empty))
      system <- api.postSystem(c, body("system notice"))
      afterSystem <- api.lastMessageAt(List(c, empty))
      systemBalance <- balance.get
      req = SendRequest(c, body("player message"), key())
      first <- api.send(human, req).map(value)
      replay <- api.send(human, req).map(value)
      afterReplay <- balance.get
      second <- api.send(human, req.copy(key = key())).map(value)
      rejected = req.copy(key = key())
      low <- api.send(human, rejected)
      remains <- balance.get
      _ <- balance.set(None)
      offline <- api.send(human, rejected)
      history <- api.history(human, c, None, 10).map(value)
      afterRejected <- api.lastMessageAt(List(c, empty))
      _ <- balance.set(Some(Mp(1)))
      retried <- api.send(human, rejected).map(value)
    yield
      assertEquals(before, Map.empty[ConversationId, Timestamp])
      assertEquals(afterSystem, Map(c -> system.sentAt))
      assertEquals(systemBalance, Some(Mp(2.5)))
      assertEquals(first, replay)
      assertEquals(afterReplay, Some(Mp(1.5)))
      assertEquals(low, Left(CommandError.NotEnoughMp(Mp(1), Mp(0.5))))
      assertEquals(remains, Some(Mp(0.5)))
      assertEquals(offline, Left(CommandError.Conflict("notInWorld")))
      assertEquals(history, List(second, first, system))
      assertEquals(afterRejected, Map(c -> second.sentAt))
      assertEquals(retried.seq.value, second.seq.value + 1)
  }

  test("M2 simultaneous sends reusing the same author/key in different conversations incur one charge") {
    for
      charges <- Ref.of[IO, Int](0)
      gate <- CyclicBarrier[IO](2)
      policy = new TestAccess:
        override def charge(actor: Actor, c: ConversationId): IO[Either[CommandError, Unit]] =
          charges.update(_ + 1).as(Right(()))
      one = chat(policy)
      two = chat(policy)
      c1 <- one.createConversation(ConversationCategory.Direct)
      c2 <- two.createConversation(ConversationCategory.Direct)
      shared = key()
      r <- (gate.await *> one.send(human, SendRequest(c1, body("one"), shared)),
        gate.await *> two.send(human, SendRequest(c2, body("two"), shared))).parTupled
      total <- charges.get
      firstRows <- countMessages(c1)
      secondRows <- countMessages(c2)
    yield
      assertEquals(List(r._1, r._2).count(_.isRight), 1)
      assertEquals(List(r._1, r._2).flatMap(_.swap.toOption), List(CommandError.Conflict("idempotencyKey")))
      assertEquals(total, 1)
      assertEquals(firstRows + secondRows, 1L)
  }
