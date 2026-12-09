package ahc.services.identity

import ahc.services.agent.api.{AgentApi, AgentSettingsApi, CardProposalApi}
import ahc.services.community.api.CommunityApi
import ahc.services.agent.objects.{AgentSettings, ChatStyle, StoredAgentSettings}
import io.circe.syntax.*
import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth, Extras, RateLimiter}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, ActorKind, AgentCredential, AgentLink, PairRequest, PairingCodeIssued, SessionSecret}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.WorldPageFixture
import ahc.shared.CommandError
import cats.effect.{IO, Resource}
import cats.effect.std.CyclicBarrier
import cats.syntax.all.*
import ch.qos.logback.classic.{Logger, PatternLayout}
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.AppenderBase
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.{Decoder, Json}
import io.circe.parser.decode
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, Uri}
import org.slf4j.LoggerFactory
import org.typelevel.ci.CIString

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.sql.{DriverManager, Statement}
import java.time.{Duration, Instant, OffsetDateTime}
import java.util.UUID
import java.util.concurrent.{ConcurrentHashMap, ConcurrentLinkedQueue}
import scala.jdk.CollectionConverters.*
import scala.util.Using

class PairingSpec extends CatsEffectSuite:
  // A separate schema keeps these tests independent of application data and other test runs.
  private val services = ResourceSuiteLocalFixture("pairing database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_pairing_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](f: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
        Using.resource(conn.createStatement())(f)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      admin { st =>
        // MigrationSpec uses this same lock while V1 installs the shared citext extension.
        st.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
        val separator = if db.url.contains("?") then "&" else "?"
        Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
          db.user, db.password, None)
      }
    }
  }.flatMap { xa =>
    WorldPageFixture.resource(xa).evalMap { page =>
      Main.chatAndSocial(xa, page.world).map((chat, social) => (xa, chat, social, page))
    }
  })
  private def database(): Transactor[IO] = services()._1

  private final class Capture extends AppenderBase[ILoggingEvent]:
    val events = new ConcurrentLinkedQueue[String]
    val codes = new ConcurrentLinkedQueue[String]
    val tokens = new ConcurrentLinkedQueue[String]
    val covered = ConcurrentHashMap.newKeySet[String]()
    val layout = new PatternLayout
    override protected def append(event: ILoggingEvent): Unit =
      events.add(layout.doLayout(event))
      ()

  private lazy val rootLogger = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME).asInstanceOf[Logger]
  private val logs = ResourceSuiteLocalFixture("pairing log capture", Resource.make(IO {
    val capture = new Capture
    capture.setContext(rootLogger.getLoggerContext)
    capture.layout.setContext(rootLogger.getLoggerContext)
    capture.layout.setPattern("%logger %msg %kvp %mdc %ex{full}%n")
    capture.layout.start()
    capture.start()
    rootLogger.addAppender(capture)
    capture
  })(capture => IO {
    rootLogger.detachAppender(capture)
    capture.stop()
    capture.layout.stop()
    capture.events.clear()
    capture.codes.clear()
    capture.tokens.clear()
  }))
  override def munitFixtures = List(services, logs)

  private def application(): HttpApp[IO] =
    val (xa, chat, social, page) = services()
    val identity = IdentityApi.live(xa)
    ApiRouter.httpApp(Auth.live(identity, page.gateway), identity, ProfileApi.live(xa), page.world, page.gateway,
      chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(page.builder)

  // Keep plaintext out of assertion diagnostics, including pretty-printed case classes.
  private def redacted(ok: Boolean, message: String): Unit = if !ok then fail(message)
  private case class Human(id: UUID, cookie: String, actor: Actor):
    override def toString: String = "Human(<redacted>)"

  private case class Reply(status: Int, bytes: Vector[Byte], session: Option[String], cache: List[String]):
    override def toString: String = s"HTTP $status"
    def body: String = new String(bytes.toArray, StandardCharsets.UTF_8)
    def as[A: Decoder]: A = decode[A](body).getOrElse(fail(s"unexpected HTTP $status body"))
    def json: Json = as[Json]
    def actor: Actor = as[Actor]
    def error: CommandError = as[CommandError]
    def code: String = as[PairingCodeIssued].code.value
    def token: String = as[AgentCredential].token.value

  private def request(app: HttpApp[IO], method: Method, path: String, body: Option[String] = None,
      cookie: Option[String] = None, bearer: Option[String] = None, csrf: Boolean = true): IO[Reply] =
    val basic = Request[IO](method, Uri.unsafeFromString(s"/api/v1/$path"))
    val entity = body.fold(basic)(v => basic.withEntity(v).putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val headers = List(Option.when(csrf && method != Method.GET)("X-AHC-CSRF" -> "1"),
      cookie.map(v => "Cookie" -> s"ahc_session=$v"), bearer.map(v => "Authorization" -> s"Bearer $v")).flatten
    val req = headers.foldLeft(entity) { case (r, (name, value)) => r.putHeaders(Header.Raw(CIString(name), value)) }
    app.run(req).flatMap { response =>
      response.body.compile.toVector.map { raw =>
        val reply = Reply(response.status.code, raw, response.cookies.find(_.name == "ahc_session").map(_.content),
          response.headers.headers.collect { case h if h.name == CIString("Cache-Control") => h.value })
        if reply.status == 200 && path == "identity/pairing-code" then logs().codes.add(reply.code)
        if reply.status == 200 && path == "identity/agent/pair" then logs().tokens.add(reply.token)
        reply
      }
    }

  private def register(app: HttpApp[IO], handle: String): IO[Human] =
    val name = handle.take(10) + "_" + UUID.randomUUID().toString.take(8)
    val body = Json.obj("handle" -> Json.fromString(name), "email" -> Json.fromString(name + "@example.invalid"),
      "password" -> Json.fromString(UUID.randomUUID().toString)).noSpaces
    request(app, Method.POST, "identity/register", Some(body)).map { result =>
      assertEquals(result.status, 200)
      val actor = result.actor
      assertEquals(actor.via, ActorKind.Human)
      Human(actor.account.id.value, result.session.getOrElse(fail("registration did not set a session")), actor)
    }

  private def issue(app: HttpApp[IO], human: Human): IO[Reply] =
    request(app, Method.POST, "identity/pairing-code", cookie = Some(human.cookie)).flatTap(r => IO(assertEquals(r.status, 200)))
  private def codeBody(value: String): String = Json.obj("code" -> Json.fromString(value)).noSpaces
  private def pair(app: HttpApp[IO], code: String): IO[Reply] =
    request(app, Method.POST, "identity/agent/pair", Some(codeBody(code)))
  private def me(app: HttpApp[IO], token: String): IO[Reply] =
    request(app, Method.GET, "identity/me", bearer = Some(token))
  private def checkError(reply: Reply, status: Int, expected: CommandError): Unit =
    assertEquals(reply.status, status)
    redacted(reply.error == expected, "wrong error variant or reason")

  private def digest(value: String): Array[Byte] =
    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))
  private def codeRows(h: Human): IO[List[(Array[Byte], Instant)]] =
    sql"SELECT code_hash, expires_at FROM pairing_codes WHERE account_id = ${h.id}"
      .query[(Array[Byte], OffsetDateTime)].to[List].transact(database()).map(_.map((hash, at) => (hash, at.toInstant)))
  private def linkRows(h: Human): IO[List[(Array[Byte], Instant)]] =
    sql"SELECT token_hash, paired_at FROM agent_links WHERE account_id = ${h.id}"
      .query[(Array[Byte], OffsetDateTime)].to[List].transact(database()).map(_.map((hash, at) => (hash, at.toInstant)))
  private def onlyHash(rows: List[(Array[Byte], Instant)], secret: String): Unit =
    assertEquals(rows.size, 1)
    val hash = rows.head._1
    redacted(MessageDigest.isEqual(hash, digest(secret)), "expected the SHA-256 of the issued value")
    redacted(!MessageDigest.isEqual(hash, secret.getBytes(StandardCharsets.UTF_8)), "stored plaintext")
  private def noStore(reply: Reply): Unit =
    assert(reply.cache.flatMap(_.split(",")).exists(_.trim.equalsIgnoreCase("no-store")), "missing Cache-Control: no-store")

  private def p1(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      reply <- issue(app, h)
      rows <- codeRows(h)
      dbNow <- sql"SELECT now()".query[OffsetDateTime].unique.transact(database())
    yield
      val issued = reply.as[PairingCodeIssued]
      val code = reply.code
      redacted(code.matches("[A-Z2-9]{8}"), "incorrect pairing code format")
      onlyHash(rows, code)
      val expiry = Instant.parse(reply.json.hcursor.get[String]("expiresAt").getOrElse(fail("missing expiry")))
      assertEquals(expiry.toEpochMilli, rows.head._2.toEpochMilli)
      assert(Duration.between(dbNow.toInstant.plusSeconds(1800), expiry).abs.compareTo(Duration.ofSeconds(5)) <= 0)
      noStore(reply)
      redacted(!issued.toString.contains(code) && !PairRequest(issued.code).toString.contains(code), "code in toString")

  private def p2(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      first <- issue(app, h)
      second <- issue(app, h)
      rows <- codeRows(h)
      refused <- pair(app, first.code)
      accepted <- pair(app, second.code)
    yield
      onlyHash(rows, second.code)
      checkError(refused, 404, CommandError.NotFound("pairingCode"))
      assertEquals(accepted.status, 200)

  private def p3(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      issued <- issue(app, h)
      result <- pair(app, issued.code)
      _ = assertEquals(result.status, 200)
      actor <- me(app, result.token)
      codes <- codeRows(h)
      links <- linkRows(h)
    yield
      val token = result.token
      redacted(token.matches("[a-zA-Z0-9_-]{43}"), "incorrect agent credential format")
      redacted(!result.as[AgentCredential].toString.contains(token), "credential in toString")
      noStore(result)
      onlyHash(links, token)
      assertEquals(codes.size, 0)
      assertEquals(actor.status, 200)
      assertEquals(actor.actor, h.actor.copy(via = ActorKind.Agent))

  private def p4(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      used <- issue(app, h)
      accepted <- pair(app, used.code)
      _ = assertEquals(accepted.status, 200)
      usedAgain <- pair(app, used.code)
      stale <- issue(app, h)
      expired <- sql"UPDATE pairing_codes SET expires_at = now() - interval '1 minute' WHERE account_id = ${h.id}"
        .update.run.transact(database())
      _ = assertEquals(expired, 1)
      staleReply <- pair(app, stale.code)
      unknown <- SessionSecret.generatePairingCode
      _ = redacted(!logs().codes.contains(unknown.value), "test requires an unissued code")
      _ = logs().codes.add(unknown.value)
      unknownReply <- pair(app, unknown.value)
    yield
      val replies = List(usedAgain, staleReply, unknownReply)
      replies.foreach(checkError(_, 404, CommandError.NotFound("pairingCode")))
      redacted(replies.forall(_.bytes == usedAgain.bytes), "error response bytes differ")

  private def p5(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      issued <- issue(app, h)
      barrier <- CyclicBarrier[IO](10)
      replies <- List.fill(10)(()).parTraverse(_ => barrier.await *> pair(app, issued.code))
      links <- linkRows(h)
      codes <- codeRows(h)
    yield
      val (successes, failures) = replies.partition(_.status == 200)
      assertEquals(successes.size, 1)
      assertEquals(failures.size, 9)
      failures.foreach(checkError(_, 404, CommandError.NotFound("pairingCode")))
      onlyHash(links, successes.head.token)
      assertEquals(codes.size, 0)

  private def p6(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      original <- issue(app, h)
      first <- pair(app, original.code)
      _ = assertEquals(first.status, 200)
      oldRows <- linkRows(h)
      secondCode <- issue(app, h)
      second <- pair(app, secondCode.code)
      _ = assertEquals(second.status, 200)
      oldActor <- me(app, first.token)
      newActor <- me(app, second.token)
      newRows <- linkRows(h)
    yield
      onlyHash(oldRows, first.token)
      onlyHash(newRows, second.token)
      checkError(oldActor, 401, CommandError.Unauthenticated)
      assertEquals(newActor.status, 200)
      assertEquals(newActor.actor, h.actor.copy(via = ActorKind.Agent))
      assert(newRows.head._2.isAfter(oldRows.head._2), "paired_at was not renewed")

  private def p7(app: HttpApp[IO], h: Human): IO[Unit] =
    for
      issued <- issue(app, h)
      linked <- pair(app, issued.code)
      _ = assertEquals(linked.status, 200)
      first <- request(app, Method.POST, "identity/agent/revoke", cookie = Some(h.cookie))
      oldActor <- me(app, linked.token)
      state <- request(app, Method.GET, "identity/agent", cookie = Some(h.cookie))
      second <- request(app, Method.POST, "identity/agent/revoke", cookie = Some(h.cookie))
      links <- linkRows(h)
    yield
      assertEquals(first.status, 204)
      checkError(oldActor, 401, CommandError.Unauthenticated)
      assertEquals(state.status, 200)
      assertEquals(state.as[AgentLink], AgentLink(false, None))
      assertEquals(second.status, 204)
      assertEquals(links.size, 0)

  private val lifecycle: List[(String, (HttpApp[IO], Human) => IO[Unit])] = List(
    "P1 issuing a pairing code persists only its digest and a thirty-minute deadline" -> p1,
    "P2 issuing a replacement invalidates the previous code" -> p2,
    "P3 anonymous pairing consumes the code and authenticates its owner as Agent" -> p3,
    "P4 used, expired and unknown code responses are byte-identical" -> p4,
    "P5 ten simultaneous requests consume one issued code exactly once" -> p5,
    "P6 replacing a link invalidates its previous credential and renews paired_at" -> p6,
    "P7 revocation is idempotent and the previous credential is invalid" -> p7
  )

  private def runLifecycle(name: String, scenario: (HttpApp[IO], Human) => IO[Unit]): IO[Unit] =
    val app = application()
    for
      human <- register(app, "lifecycle")
      _ <- scenario(app, human)
      _ <- IO(logs().covered.add(name))
    yield ()

  lifecycle.foreach { case (name, scenario) => test(name) { runLifecycle(name, scenario) } }

  private def checkLogs(): IO[Unit] =
    // Running P12 alone still exercises the same routes and values as the seven individual tests.
    lifecycle.traverse_ { case (name, scenario) =>
      if logs().covered.contains(name) then IO.unit else runLifecycle(name, scenario)
    } *> IO {
      val capture = logs()
      val marker = "PairingSpec log capture control"
      LoggerFactory.getLogger(classOf[PairingSpec]).warn(marker)
      val messages = capture.events.asScala.toVector
      assert(messages.exists(_.contains(marker)), "Logback appender did not receive the control event")
      assertEquals(capture.covered.size(), 7)
      assert(!capture.codes.isEmpty && !capture.tokens.isEmpty, "missing generated secrets for the log comparison")
      val generated = capture.codes.asScala.iterator ++ capture.tokens.asScala.iterator
      redacted(!generated.exists(secret => messages.exists(_.contains(secret))), "pairing secret present in backend log")
    }

  private type PairingRows = List[(List[Byte], java.time.Instant)]
  private def pairingState(h: Human): IO[(PairingRows, PairingRows)] =
    (codeRows(h), linkRows(h)).mapN { (codes, links) =>
      (codes.map((hash, at) => (hash.toList, at)), links.map((hash, at) => (hash.toList, at)))
    }

  test("P8 human sees pairing state and the database pairing timestamp") {
    val app = application()
    for
      h <- register(app, "state_p8")
      before <- request(app, Method.GET, "identity/agent", cookie = Some(h.cookie))
      issued <- issue(app, h)
      paired <- pair(app, issued.code)
      after <- request(app, Method.GET, "identity/agent", cookie = Some(h.cookie))
      rows <- linkRows(h)
    yield
      assertEquals(before.status, 200)
      assertEquals(before.json.hcursor.get[Boolean]("paired").toOption, Some(false))
      assertEquals(paired.status, 200)
      assertEquals(after.status, 200)
      assertEquals(after.json.hcursor.get[Boolean]("paired").toOption, Some(true))
      assertEquals(rows.size, 1)
      val pairedAt = after.json.hcursor.get[java.time.Instant]("pairedAt").toOption
      assertEquals(pairedAt, Some(rows.head._2.truncatedTo(java.time.temporal.ChronoUnit.MILLIS)))
  }

  test("P9 all three human-only routes enforce credential type before changing pairing state") {
    val app = application()
    val routes = List(
      (Method.POST, "identity/pairing-code", 200),
      (Method.POST, "identity/agent/revoke", 204),
      (Method.GET, "identity/agent", 200)
    )
    for
      h <- register(app, "guard_p9")
      issued <- issue(app, h)
      credential <- pair(app, issued.code)
      _ <- issue(app, h)
      baseline <- pairingState(h)
      _ = assertEquals((baseline._1.size, baseline._2.size), (1, 1))
      _ <- routes.traverse_ { case (method, path, _) =>
        for
          missing <- request(app, method, path)
          _ = checkError(missing, 401, CommandError.Unauthenticated)
          invalid <- request(app, method, path, cookie = Some("unrecognized-test-session"))
          _ = checkError(invalid, 401, CommandError.Unauthenticated)
          agent <- request(app, method, path, bearer = Some(credential.token))
          _ = checkError(agent, 403, CommandError.Forbidden("humanOnly"))
          both <- request(app, method, path, cookie = Some(h.cookie), bearer = Some(credential.token))
          _ = assertEquals(both.status, 400)
          _ = both.error match
            case CommandError.Invalid("credentials", _) => ()
            case _ => fail("expected Invalid credentials")
          after <- pairingState(h)
        yield redacted(after == baseline, s"$method $path changed persisted pairing state on denial")
      }
      _ <- routes.traverse_ { case (method, path, status) =>
        request(app, method, path, cookie = Some(h.cookie)).map(r => assertEquals(r.status, status))
      }
    yield ()
  }

  test("P10 a paired Agent can use identity/me and profile/directory") {
    val app = application()
    for
      h <- register(app, "allowed_p10")
      issued <- issue(app, h)
      paired <- pair(app, issued.code)
      me <- request(app, Method.GET, "identity/me", bearer = Some(paired.token))
      directory <- services()._4.delegatedPage(h.actor.account.id).use { _ =>
        request(app, Method.GET, "profile/directory", bearer = Some(paired.token))
      }
    yield
      assertEquals(me.status, 200)
      assertEquals(me.actor, h.actor.copy(via = ActorKind.Agent))
      assertEquals(directory.status, 200)
  }

  test("P11 all three pairing POSTs reject a missing CSRF header without writing") {
    val app = application()
    for
      h <- register(app, "csrf_p11")
      original <- issue(app, h)
      linked <- pair(app, original.code)
      _ = assertEquals(linked.status, 200)
      pending <- issue(app, h)
      before <- pairingState(h)
      _ = assertEquals((before._1.size, before._2.size), (1, 1))
      _ <- List(
        request(app, Method.POST, "identity/pairing-code", cookie = Some(h.cookie), csrf = false),
        request(app, Method.POST, "identity/agent/pair", body = Some(codeBody(pending.code)), csrf = false),
        request(app, Method.POST, "identity/agent/revoke", cookie = Some(h.cookie), csrf = false)
      ).traverse_ { operation =>
        for
          rejected <- operation
          _ = checkError(rejected, 403, CommandError.Forbidden("csrf"))
          after <- pairingState(h)
        yield redacted(after == before, "CSRF rejection changed persisted pairing state")
      }
    yield ()
  }

  test("P14 agent settings: the human writes, the agent only reads, custom style needs a sentence") {
    val (xa, chat, social, page) = services()
    val identity = IdentityApi.live(xa)
    val app = ApiRouter.configured(Auth.live(identity, page.gateway), identity, ProfileApi.live(xa), page.world,
      page.gateway, chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173",
      limiter = RateLimiter.unlimited, lanPort = None, extras = Extras(AgentSettingsApi.live(xa)))(page.builder)
    val chosen = AgentSettings.recommended.copy(autoAccept = ahc.services.agent.objects.AutoAccept.Everyone)
    val customMissing = AgentSettings.recommended.copy(style = ChatStyle.Custom).asJson.noSpaces
    for
      h <- register(app, "settings")
      code <- issue(app, h).map(_.code)
      token <- pair(app, code).map(_.token)
      missing <- request(app, Method.GET, "agent/settings", bearer = Some(token))
      saved <- request(app, Method.PUT, "agent/settings", Some(chosen.asJson.noSpaces), cookie = Some(h.cookie))
      read <- request(app, Method.GET, "agent/settings", bearer = Some(token))
      human <- request(app, Method.GET, "agent/settings", cookie = Some(h.cookie))
      agentWrite <- request(app, Method.PUT, "agent/settings", Some(AgentSettings.recommended.asJson.noSpaces), bearer = Some(token))
      bad <- request(app, Method.PUT, "agent/settings", Some(customMissing), cookie = Some(h.cookie))
      after <- request(app, Method.GET, "agent/settings", bearer = Some(token))
    yield
      checkError(missing, 404, CommandError.NotFound("agentSettings"))
      assertEquals(saved.status, 200)
      assertEquals(read.as[StoredAgentSettings].settings, chosen)
      assertEquals(human.as[StoredAgentSettings], read.as[StoredAgentSettings])
      checkError(agentWrite, 403, CommandError.Forbidden("humanOnly"))
      assertEquals(bad.status, 400)
      assertEquals(after.as[StoredAgentSettings], read.as[StoredAgentSettings])
  }
  test("P15 card proposals: the agent proposes once a day, the human sees it and one click applies it") {
    val (xa, chat, social, page) = services()
    val identity = IdentityApi.live(xa)
    val profiles = ProfileApi.live(xa)
    val app = ApiRouter.configured(Auth.live(identity, page.gateway), identity, profiles, page.world,
      page.gateway, chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173",
      limiter = RateLimiter.unlimited, lanPort = None,
      extras = Extras(AgentSettingsApi.live(xa), CardProposalApi.live(xa, profiles)))(page.builder)
    for
      h <- register(app, "proposal")
      code <- issue(app, h).map(_.code)
      token <- pair(app, code).map(_.token)
      current <- request(app, Method.GET, s"profile/card/${h.id}", cookie = Some(h.cookie))
      face = current.as[Json].hcursor.downField("face").focus.get
      changed = face.deepMerge(Json.obj("bio" -> Json.fromString("最近迷上了攀岩")))
      body = (note: String) => Json.obj("card" -> changed, "note" -> Json.fromString(note)).noSpaces
      emptyNote <- request(app, Method.POST, "agent/proposal", Some(body("  ")), bearer = Some(token))
      first <- request(app, Method.POST, "agent/proposal", Some(body("聊天里主人提到最近在攀岩")), bearer = Some(token))
      second <- request(app, Method.POST, "agent/proposal", Some(body("再改一次")), bearer = Some(token))
      agentList <- request(app, Method.GET, "agent/proposals", bearer = Some(token))
      listed <- request(app, Method.GET, "agent/proposals", cookie = Some(h.cookie))
      id = first.as[Json].hcursor.downField("id").as[String].toOption.get
      agentDecides <- request(app, Method.POST, "agent/proposals/decide",
        Some(Json.obj("id" -> Json.fromString(id), "accept" -> Json.True).noSpaces), bearer = Some(token))
      accepted <- request(app, Method.POST, "agent/proposals/decide",
        Some(Json.obj("id" -> Json.fromString(id), "accept" -> Json.True).noSpaces), cookie = Some(h.cookie))
      again <- request(app, Method.POST, "agent/proposals/decide",
        Some(Json.obj("id" -> Json.fromString(id), "accept" -> Json.False).noSpaces), cookie = Some(h.cookie))
      after <- request(app, Method.GET, s"profile/card/${h.id}", cookie = Some(h.cookie))
      empty <- request(app, Method.GET, "agent/proposals", cookie = Some(h.cookie))
    yield
      assertEquals(emptyNote.status, 400)
      assertEquals(first.status, 200)
      checkError(second, 409, CommandError.Conflict("proposalDailyLimit"))
      checkError(agentList, 403, CommandError.Forbidden("humanOnly"))
      assertEquals(listed.as[Json].asArray.map(_.size), Some(1))
      checkError(agentDecides, 403, CommandError.Forbidden("humanOnly"))
      assertEquals(accepted.status, 204)
      checkError(again, 404, CommandError.NotFound("proposal"))
      assertEquals(after.as[Json].hcursor.downField("face").downField("bio").as[String], Right("最近迷上了攀岩"))
      assertEquals(empty.as[Json].asArray.map(_.size), Some(0))
  }
  test("P16 global chat: humans only, new accounts wait 10 minutes, rate limits, reports keep the line, mute and invisibility") {
    val (xa, chat, social, page) = services()
    val identity = IdentityApi.live(xa)
    val profiles = ProfileApi.live(xa)
    for
      clockRef <- cats.effect.Ref.of[IO, ahc.shared.SharedTypes.Timestamp](ahc.shared.SharedTypes.Timestamp.fromInstant(Instant.now()))
      community <- CommunityApi.live(xa, page.world, inviteRequired = false, clock = clockRef.get)
      app = ApiRouter.configured(Auth.live(identity, page.gateway), identity, profiles, page.world,
        page.gateway, chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173",
        limiter = RateLimiter.unlimited, lanPort = None,
        extras = Extras(AgentSettingsApi.unavailable, community = community))(page.builder)
      say = (who: Human, text: String) => request(app, Method.POST, "community/chat",
        Some(Json.obj("text" -> Json.fromString(text)).noSpaces), cookie = Some(who.cookie))
      a <- register(app, "global_a")
      b <- register(app, "global_b")
      token <- issue(app, a).flatMap(r => pair(app, r.code)).map(_.token)
      info <- request(app, Method.GET, "community/info")
      fresh <- request(app, Method.GET, "community/chat", cookie = Some(a.cookie))
      tooEarly <- say(a, "大家好")
      agentRead <- request(app, Method.GET, "community/chat", bearer = Some(token))
      _ <- clockRef.update(_.plusSeconds(11 * 60))
      first <- say(a, "  大家好\n我是新来的 ")
      tooFast <- say(a, "再说一句")
      blank <- say(b, "   ")
      seen <- request(app, Method.GET, "community/chat?after=0", cookie = Some(b.cookie))
      seq = first.as[Json].hcursor.downField("seq").as[Long].toOption.get
      reported <- request(app, Method.POST, "community/report",
        Some(Json.obj("seq" -> Json.fromLong(seq), "reason" -> Json.fromString("刷屏")).noSpaces), cookie = Some(b.cookie))
      self <- request(app, Method.POST, "community/report",
        Some(Json.obj("seq" -> Json.fromLong(seq), "reason" -> Json.fromString("自己")).noSpaces), cookie = Some(a.cookie))
      gone <- request(app, Method.POST, "community/report",
        Some(Json.obj("seq" -> Json.fromLong(999), "reason" -> Json.fromString("找不到")).noSpaces), cookie = Some(b.cookie))
      excerpt <- sql"SELECT excerpt FROM reports WHERE reporter_id = ${b.id}".query[String].to[List].transact(xa)
      _ <- sql"INSERT INTO global_mutes (account_id, until) VALUES (${b.id}, now() + interval '1 hour')".update.run.transact(xa)
      muted <- say(b, "我被禁言了吗")
      mutedPage <- request(app, Method.GET, "community/chat", cookie = Some(b.cookie))
      hide <- request(app, Method.PUT, "community/visibility", Some(Json.obj("invisible" -> Json.True).noSpaces), cookie = Some(a.cookie))
      crowds <- request(app, Method.GET, "community/crowds", cookie = Some(a.cookie))
      stored <- sql"SELECT count(*) FROM map_invisible WHERE account_id = ${a.id}".query[Int].unique.transact(xa)
    yield
      assertEquals(info.as[Json], Json.obj("inviteRequired" -> Json.False))
      assert(fresh.as[Json].hcursor.downField("canSpeakAt").as[String].isRight, fresh.body)
      checkError(tooEarly, 403, CommandError.Forbidden("newAccount"))
      checkError(agentRead, 403, CommandError.Forbidden("humanOnly"))
      assertEquals(first.status, 200)
      assertEquals(first.as[Json].hcursor.downField("text").as[String], Right("大家好 我是新来的"))
      assertEquals(tooFast.status, 429)
      assertEquals(blank.status, 400)
      assertEquals(seen.as[Json].hcursor.downField("lines").as[List[Json]].map(_.map(_.hcursor.downField("handle").as[String].toOption.get)),
        Right(List(a.actor.account.handle.value)))
      assertEquals(reported.status, 204)
      assertEquals(self.status, 400)
      checkError(gone, 404, CommandError.NotFound("line"))
      assertEquals(excerpt, List("大家好 我是新来的"))
      checkError(muted, 403, CommandError.Forbidden("muted"))
      assertEquals(mutedPage.as[Json].hcursor.downField("muted").as[Boolean], Right(true))
      assertEquals(hide.status, 200)
      assertEquals(crowds.as[Json].hcursor.downField("invisible").as[Boolean], Right(true))
      assertEquals(stored, 1)
  }

  test("P17 invite-code registration: required code, case and dashes ignored, used up, refunded on a conflict") {
    val (xa, chat, social, page) = services()
    val identity = IdentityApi.live(xa, inviteRequired = true)
    val app = ApiRouter.httpApp(Auth.live(identity, page.gateway), identity, ProfileApi.live(xa), page.world, page.gateway,
      chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(page.builder)
    val stamp = UUID.randomUUID().toString.take(6)
    def body(handle: String, invite: Option[String]) = Json.obj("handle" -> Json.fromString(handle),
      "email" -> Json.fromString(handle + "@example.invalid"), "password" -> Json.fromString(UUID.randomUUID().toString),
      "invite" -> invite.fold(Json.Null)(Json.fromString)).dropNullValues.noSpaces
    val one = ("P" + stamp.toUpperCase.filter(_.isLetterOrDigit) + "AAAAAA").take(8)
    val two = ("Q" + stamp.toUpperCase.filter(_.isLetterOrDigit) + "BBBBBB").take(8)
    for
      _ <- sql"INSERT INTO invite_codes (code, uses) VALUES ($one, 1), ($two, 1)".update.run.transact(xa)
      none <- request(app, Method.POST, "identity/register", Some(body(s"inv_none_$stamp", None)))
      wrong <- request(app, Method.POST, "identity/register", Some(body(s"inv_wrong_$stamp", Some("NOPE1234"))))
      ok <- request(app, Method.POST, "identity/register", Some(body(s"inv_ok_$stamp", Some(one.toLowerCase.patch(4, "-", 0)))))
      usedUp <- request(app, Method.POST, "identity/register", Some(body(s"inv_late_$stamp", Some(one))))
      clash <- request(app, Method.POST, "identity/register", Some(body(s"inv_ok_$stamp", Some(two))))
      left <- sql"SELECT used FROM invite_codes WHERE code = $two".query[Int].unique.transact(xa)
    yield
      checkError(none, 403, CommandError.Forbidden("invite"))
      checkError(wrong, 403, CommandError.Forbidden("invite"))
      assertEquals(ok.status, 200)
      checkError(usedUp, 403, CommandError.Forbidden("invite"))
      assertEquals(clash.status, 409)
      assertEquals(left, 0)
  }
  test("P18 a banned account cannot log in; lifting the ban restores login") {
    val app = application()
    val handle = "banned_" + UUID.randomUUID().toString.take(8)
    val password = UUID.randomUUID().toString
    val login = Json.obj("email" -> Json.fromString(handle + "@example.invalid"), "password" -> Json.fromString(password)).noSpaces
    for
      created <- request(app, Method.POST, "identity/register", Some(Json.obj("handle" -> Json.fromString(handle),
        "email" -> Json.fromString(handle + "@example.invalid"), "password" -> Json.fromString(password)).noSpaces))
      id = created.actor.account.id.value
      _ <- sql"INSERT INTO account_bans (account_id, until) VALUES ($id, now() + interval '1 day')".update.run.transact(database())
      refused <- request(app, Method.POST, "identity/login", Some(login))
      wrong <- request(app, Method.POST, "identity/login", Some(login.replace(password, "x" * 12)))
      _ <- sql"DELETE FROM account_bans WHERE account_id = $id".update.run.transact(database())
      allowed <- request(app, Method.POST, "identity/login", Some(login))
    yield
      assertEquals(created.status, 200)
      checkError(refused, 403, CommandError.Forbidden("banned"))
      checkError(wrong, 401, CommandError.Unauthenticated)
      assertEquals(allowed.status, 200)
  }

  test("P12 logs emitted during P1–P7 contain no pairing-code or bearer-token plaintext") {
    checkLogs()
  }

  test("P13 deleting a test account cascades its active link and outstanding pairing code") {
    val app = application()
    for
      h <- register(app, "cascade_p13")
      issued <- issue(app, h)
      linked <- pair(app, issued.code)
      _ = assertEquals(linked.status, 200)
      _ <- issue(app, h)
      before <- pairingState(h)
      deleted <- sql"DELETE FROM accounts WHERE id = ${h.id}".update.run.transact(database())
      // Query the child tables directly by the recorded account id; joining accounts would mask an orphan.
      codes <- sql"SELECT count(*) FROM pairing_codes WHERE account_id = ${h.id}".query[Long].unique.transact(database())
      links <- sql"SELECT count(*) FROM agent_links WHERE account_id = ${h.id}".query[Long].unique.transact(database())
    yield
      assertEquals((before._1.size, before._2.size), (1, 1))
      assertEquals(deleted, 1)
      assertEquals((codes, links), (0L, 0L))
  }
