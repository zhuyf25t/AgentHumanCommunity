package ahc.services.identity

import ahc.services.agent.api.AgentApi
import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.GameRules
import ahc.shared.CommandError
import cats.effect.{IO, Resource}
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import io.circe.Json
import io.circe.parser.decode
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, HttpApp, Method, Request, ResponseCookie, SameSite, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.sql.{DriverManager, Statement}
import java.util.{Base64, Locale, UUID}
import scala.util.Using

class IdentitySpec extends CatsEffectSuite:
  // A separate schema keeps these tests independent of application data and other test runs.
  private val services = ResourceSuiteLocalFixture("identity database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_identity_" + UUID.randomUUID().toString.replace("-", "")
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
  }.evalMap { xa =>
    Main.chatAndSocial(xa, WorldApi.m0Placeholder).map((chat, social) => (xa, chat, social))
  })
  private def database(): Transactor[IO] = services()._1

  private val websocket = ResourceSuiteLocalFixture("HTTP router", for
    gateway <- Gateway.live(WorldApi.m0Placeholder, GatewayTiming.from(GameRules.default))
    builder <- Resource.eval(WebSocketBuilder2[IO])
  yield (gateway, builder))
  override def munitFixtures = List(services, websocket)

  private val password = "identity-test-password"
  private def email(handle: String): String = s"$handle@example.invalid"
  private def json(fields: (String, String)*): String =
    Json.fromFields(fields.map((key, value) => key -> Json.fromString(value))).noSpaces

  private def application(secure: Boolean = false): HttpApp[IO] =
    val (xa, chat, social) = services()
    val identity = IdentityApi.live(xa)
    val (gateway, builder) = websocket()
    ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(xa), WorldApi.m0Placeholder, gateway,
      chat, social, AgentApi.unavailable, cookieSecure = secure, publicOrigin = "http://localhost:5173")(builder)

  private case class Reply(status: Int, body: String, session: Option[ResponseCookie]):
    override def toString: String = s"HTTP $status"
    def cookie: ResponseCookie = session.getOrElse(fail("missing ahc_session cookie"))
    def actor: Actor =
      assertEquals(status, 200)
      decode[Actor](body).getOrElse(fail("expected an Actor"))
    def error: CommandError = decode[CommandError](body).getOrElse(fail("expected a CommandError"))

  private def request(app: HttpApp[IO], method: Method, endpoint: String, body: Option[String] = None,
    csrf: Option[String] = None, cookie: Option[String] = None, bearer: Option[String] = None): IO[Reply] =
    val base = Request[IO](method, Uri.unsafeFromString(s"/api/v1/identity/$endpoint"))
    val entity = body.fold(base)(value => base.withEntity(value)
      .putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val headers = List(csrf.map("X-AHC-CSRF" -> _), cookie.map(t => "Cookie" -> s"ahc_session=$t"),
      bearer.map(t => "Authorization" -> s"Bearer $t")).flatten
    val req = headers.foldLeft(entity) { case (r, (name, value)) => r.putHeaders(Header.Raw(CIString(name), value)) }
    app.run(req).flatMap(r => r.as[String].map(Reply(r.status.code, _, r.cookies.find(_.name == "ahc_session"))))

  private def register(app: HttpApp[IO], handle: String, address: String): IO[Reply] =
    request(app, Method.POST, "register", Some(json("email" -> address, "password" -> password, "handle" -> handle)), Some("1"))
  private def register(app: HttpApp[IO], handle: String): IO[Reply] = register(app, handle, email(handle))
  private def login(app: HttpApp[IO], address: String, candidate: String): IO[Reply] =
    request(app, Method.POST, "login", Some(json("email" -> address, "password" -> candidate)), Some("1"))

  private def checkError(reply: Reply, status: Int, expected: CommandError): Unit =
    assertEquals(reply.status, status)
    assert(reply.error == expected, "unexpected command error")
  private def checkInvalid(reply: Reply, field: String): Unit =
    assertEquals(reply.status, 400)
    reply.error match
      case CommandError.Invalid(name, reason) =>
        assertEquals(name, field)
        assert(reason.trim.nonEmpty)
        assert(!reason.contains(password), "invalid response disclosed the fixture password")
      case _ => fail("expected Invalid")
  private def checkCookie(reply: Reply, secure: Boolean, maxAge: Long): Unit =
    val cookie = reply.cookie
    assert(cookie.httpOnly)
    assertEquals(cookie.sameSite, Some(SameSite.Strict))
    assertEquals(cookie.path, Some("/"))
    assertEquals(cookie.maxAge, Some(maxAge))
    assertEquals(cookie.secure, secure)

  private def digest(value: String): Array[Byte] =
    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))
  private def sessionCount(address: String): IO[Long] =
    sql"""SELECT count(*) FROM human_sessions s JOIN accounts a ON s.account_id = a.id
          WHERE a.email = $address""".query[Long].unique.transact(database())

  test("I1 registration creates a Human actor, a cookie and a digest-only 30-day session") {
    val app = application()
    val handle = "register_case"
    val address = email(handle)
    for
      result <- register(app, handle)
      row <- sql"""SELECT a.password_hash, s.token_hash,
                    s.expires_at BETWEEN now() + interval '720 hours' - interval '1 minute'
                                     AND now() + interval '720 hours' + interval '1 minute'
                  FROM accounts a JOIN human_sessions s ON s.account_id = a.id WHERE a.email = $address"""
        .query[(String, Array[Byte], Boolean)].unique.transact(database())
    yield
      val actor = result.actor
      assertEquals(actor.via, ActorKind.Human)
      assertEquals(actor.account.email.value, address)
      assertEquals(actor.account.handle.value, handle)
      checkCookie(result, secure = false, maxAge = 2592000L)
      val token = result.cookie.content
      assert(token.matches("[A-Za-z0-9_-]{43}"), "invalid session cookie encoding")
      assertEquals(Base64.getUrlDecoder.decode(token).length, 32)
      assert(row._1.startsWith("pbkdf2-sha256$600000$"), "invalid password hash format")
      assert(!row._1.contains(password), "plaintext password persisted")
      assert(MessageDigest.isEqual(row._2, digest(token)), "stored digest differs from SHA-256(cookie)")
      assert(row._3, "incorrect session lifetime")
      assert(!List(password, token, row._1).exists(result.body.contains), "credentials in registration body")
  }

  test("I2 duplicate email is case-insensitive") {
    val app = application()
    for
      first <- register(app, "email_first")
      duplicate <- register(app, "email_second", email("email_first").toUpperCase(Locale.ROOT))
    yield
      assertEquals(first.status, 200)
      checkError(duplicate, 409, CommandError.Conflict("email"))
  }

  test("I3 duplicate handle reports a handle conflict") {
    val app = application()
    for
      first <- register(app, "handle_case")
      duplicate <- register(app, "handle_case", email("different"))
    yield
      assertEquals(first.status, 200)
      checkError(duplicate, 409, CommandError.Conflict("handle"))
  }

  test("I4 malformed body and invalid email, handle, password or missing fields return Invalid") {
    val app = application()
    val handle = "validation_case"
    val address = email(handle)
    val invalid = List(
      json("email" -> "missing-at", "handle" -> handle, "password" -> password),
      json("email" -> address, "handle" -> "UpperCase", "password" -> password),
      json("email" -> address, "handle" -> handle, "password" -> "1234567"),
      json("email" -> address, "password" -> password), "{"
    )
    invalid.traverse_(body => request(app, Method.POST, "register", Some(body), Some("1")).map(checkInvalid(_, "body")))
  }

  test("I5 correct login creates a distinct session and secure cookies when configured") {
    val app = application(secure = true)
    val handle = "login_case"
    for
      registration <- register(app, handle)
      loggedIn <- login(app, email(handle), password)
      count <- sessionCount(email(handle))
    yield
      assertEquals(loggedIn.actor, registration.actor)
      checkCookie(registration, secure = true, maxAge = 2592000L)
      checkCookie(loggedIn, secure = true, maxAge = 2592000L)
      assert(loggedIn.cookie.content != registration.cookie.content, "login reused the registration session")
      assertEquals(count, 2L)
  }

  test("I6 wrong password and unknown email return identical Unauthenticated responses") {
    val app = application()
    for
      registration <- register(app, "bad_login")
      wrong <- login(app, email("bad_login"), "incorrect-password")
      unknown <- login(app, email("unknown"), "incorrect-password")
    yield
      assertEquals(registration.status, 200)
      checkError(wrong, 401, CommandError.Unauthenticated)
      checkError(unknown, 401, CommandError.Unauthenticated)
      assert(wrong.body == unknown.body, "failure bodies differ")
  }

  test("I7 valid session authenticates me as Human without a CSRF header") {
    val app = application()
    for
      registration <- register(app, "me_case")
      me <- request(app, Method.GET, "me", cookie = Some(registration.cookie.content))
    yield
      assertEquals(me.actor, registration.actor)
      assertEquals(me.actor.via, ActorKind.Human)
  }

  test("I8 missing, unknown and expired sessions are unauthenticated") {
    val app = application()
    val handle = "expired_case"
    val address = email(handle)
    for
      registration <- register(app, handle)
      expiredRows <- sql"""UPDATE human_sessions SET expires_at = now() - interval '1 second'
                           WHERE account_id = (SELECT id FROM accounts WHERE email = $address)"""
        .update.run.transact(database())
      replies <- List(None, Some("unknown-session"), Some(registration.cookie.content))
        .traverse(token => request(app, Method.GET, "me", cookie = token))
    yield
      assertEquals(expiredRows, 1)
      replies.foreach(checkError(_, 401, CommandError.Unauthenticated))
  }

  test("I9 a session cookie and a bearer together return Invalid credentials") {
    val app = application()
    for
      registration <- register(app, "dual_case")
      result <- request(app, Method.GET, "me", cookie = Some(registration.cookie.content), bearer = Some("other-token"))
    yield checkInvalid(result, "credentials")
  }

  test("I10 a linked bearer authenticates the same account as Agent") {
    val app = application()
    val handle = "agent_case"
    val address = email(handle)
    val bearer = UUID.randomUUID().toString
    val hash = digest(bearer)
    for
      registration <- register(app, handle)
      linked <- sql"""INSERT INTO agent_links(account_id, token_hash, paired_at)
                      SELECT id, $hash, now() FROM accounts WHERE email = $address""".update.run.transact(database())
      me <- request(app, Method.GET, "me", bearer = Some(bearer))
    yield
      assertEquals(linked, 1)
      assertEquals(me.actor, registration.actor.copy(via = ActorKind.Agent))
  }

  test("I11 logout clears the cookie, deletes the session, and tolerates a repeated logout") {
    val app = application()
    val handle = "logout_case"
    for
      registration <- register(app, handle)
      token = Some(registration.cookie.content)
      logout <- request(app, Method.POST, "logout", csrf = Some("1"), cookie = token)
      count <- sessionCount(email(handle))
      me <- request(app, Method.GET, "me", cookie = token)
      repeated <- request(app, Method.POST, "logout", csrf = Some("1"), cookie = token)
    yield
      assertEquals(logout.status, 204)
      assert(logout.body.isEmpty)
      checkCookie(logout, secure = false, maxAge = 0L)
      assert(logout.cookie.content.isEmpty, "logout did not clear the cookie")
      assertEquals(count, 0L)
      checkError(me, 401, CommandError.Unauthenticated)
      assertEquals(repeated.status, 204)
  }

  test("I12 API writes require X-AHC-CSRF: 1 before routing or writing any account") {
    val app = application()
    val handle = "csrf_case"
    val address = email(handle)
    val body = Some(json("email" -> address, "handle" -> handle, "password" -> password))
    for
      missing <- List(Method.POST, Method.PUT, Method.PATCH, Method.DELETE)
        .traverse(method => request(app, method, "register", body))
      incorrect <- request(app, Method.POST, "register", body, csrf = Some("0"))
      count <- sql"SELECT count(*) FROM accounts WHERE email = $address".query[Long].unique.transact(database())
    yield
      (incorrect :: missing).foreach(checkError(_, 403, CommandError.Forbidden("csrf")))
      assertEquals(count, 0L)
  }
