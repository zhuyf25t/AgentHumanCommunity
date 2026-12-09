package ahc.services.profile

import ahc.services.agent.api.AgentApi
import ahc.Main
import ahc.infrastructure.{ApiRouter, AppConfig, Auth}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.IdentityTypes.{AccountId, AgentToken, SessionToken}
import ahc.services.identity.objects.SessionSecret
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.WorldPageFixture
import ahc.shared.CommandError
import cats.effect.{IO, Resource}
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.Json
import io.circe.parser.parse
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, Method, Request, Uri}
import org.typelevel.ci.CIString

import java.sql.{DriverManager, Statement}
import java.time.OffsetDateTime
import java.util.UUID
import scala.util.Using

class ProfileSpec extends CatsEffectSuite:
  private case class Member(id: UUID, handle: String)
  private val members = (1 to 25).map { n =>
    Member(UUID.randomUUID(), if n == 1 then "abcdefghijklmnopqrst" else f"user$n%02d")
  }.toVector

  private val services = ResourceSuiteLocalFixture("profile database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_profile_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](f: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
        Using.resource(conn.createStatement())(f)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      admin { st =>
        // All three migration fixtures share the citext installation in public.
        st.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
        val separator = if db.url.contains("?") then "&" else "?"
        Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
          db.user, db.password, None)
      }.flatTap { xa =>
        members.reverse.toList.traverse_ { m =>
          sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
                VALUES (${m.id}, ${m.handle + "@example.invalid"}, ${m.handle}, 'unused', now())""".update.run
        }.transact(xa)
      }
    }
  }.flatMap { xa =>
    WorldPageFixture.resource(xa).evalMap { page =>
      Main.chatAndSocial(xa, page.world).map((chat, social) => (xa, chat, social, page))
    }
  })
  private def database(): Transactor[IO] = services()._1

  override def munitFixtures = List(services)

  private def session(member: Member): IO[Header.Raw] =
    SessionSecret.generate.flatMap { token =>
      val hash = SessionSecret.digest(token)
      sql"""INSERT INTO human_sessions(token_hash,account_id,expires_at)
            VALUES ($hash, ${member.id}, now() + interval '1 day')""".update.run.transact(database())
        .as(Header.Raw(CIString("Cookie"), s"ahc_session=${token.value}"))
    }

  private def face(name: String = "Hello", sprite: String = "Coder", bio: String = "Hi", tags: List[String] = Nil): Json =
    Json.obj("displayName" -> Json.fromString(name), "sprite" -> Json.fromString(sprite), "bio" -> Json.fromString(bio),
      "tags" -> Json.fromValues(tags.map(Json.fromString)))

  private def card(member: Member, face: Json): Json =
    Json.obj("accountId" -> Json.fromString(member.id.toString), "handle" -> Json.fromString(member.handle), "face" -> face)

  private case class Reply(status: Int, json: Json):
    def success: Json =
      assertEquals(status, 200)
      json
    def error: CommandError = json.as[CommandError].getOrElse(fail("expected a CommandError"))

  private def request(method: Method, path: String, auth: Option[Header.Raw] = None,
      body: Option[Json] = None, csrf: Boolean = false): IO[Reply] =
    val (xa, chat, social, page) = services()
    val identity = IdentityApi.live(xa)
    val app = ApiRouter.httpApp(Auth.live(identity, page.gateway), identity, ProfileApi.live(xa), page.world, page.gateway,
      chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(page.builder)
    val base = Request[IO](method, Uri.unsafeFromString(s"/api/v1/profile/$path"))
    val entity = body.fold(base)(j => base.withEntity(j.noSpaces).putHeaders(Header.Raw(CIString("Content-Type"), "application/json")))
    val authenticated = auth.fold(entity)(h => entity.putHeaders(h))
    val req = if csrf then authenticated.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1")) else authenticated
    app.run(req).flatMap { response => response.as[String].map { text =>
      val json = parse(text).getOrElse(fail(s"expected JSON, HTTP ${response.status.code}"))
      assert(json.findAllByKey("email").isEmpty && !text.contains("@example.invalid"), "profile response exposed an email")
      Reply(response.status.code, json)
    }}

  private def get(member: Member, auth: Header.Raw): IO[Reply] = request(Method.GET, s"card/${member.id}", Some(auth))
  private def put(auth: Header.Raw, body: Json): IO[Reply] = request(Method.PUT, "card", Some(auth), Some(body), csrf = true)
  private def count(member: Member): IO[Long] =
    sql"SELECT count(*) FROM player_cards WHERE account_id = ${member.id}".query[Long].unique.transact(database())
  private def updatedAt(member: Member): IO[OffsetDateTime] =
    sql"SELECT updated_at FROM player_cards WHERE account_id = ${member.id}".query[OffsetDateTime].unique.transact(database())
  private def invalid(reply: Reply, field: Option[String] = None): Unit =
    assertEquals(reply.status, 400)
    reply.error match
      case CommandError.Invalid(actual, reason) =>
        field.foreach(expected => assertEquals(actual, expected))
        assert(reason.trim.nonEmpty)
      case _ => fail("expected Invalid")

  test("P1 all three profile endpoints require authentication") {
    for
      read <- request(Method.GET, s"card/${members.head.id}")
      write <- request(Method.PUT, "card", body = Some(face()), csrf = true)
      page <- request(Method.GET, "directory")
    yield List(read, write, page).foreach { r =>
      assertEquals(r.status, 401)
      assertEquals(r.error, CommandError.Unauthenticated)
    }
  }

  test("P2 another member can read the derived default face without creating a card row") {
    val target = members.head
    for
      reader <- session(members(1))
      reply <- get(target, reader)
      rows <- count(target)
    yield
      assertEquals(reply.success, card(target, face("abcdefghijklmnop", "Scholar", "")))
      assertEquals(rows, 0L)
  }

  test("P3 repeated PUT replaces one card and advances updated_at; GET reads the saved face") {
    val owner = members(2)
    val first = face("First", tags = List("art"))
    val second = face("Second", "Painter", "青山", List("Art", "art"))
    for
      auth <- session(owner)
      put1 <- put(auth, first)
      stamp1 <- updatedAt(owner)
      get1 <- get(owner, auth)
      put2 <- put(auth, second)
      stamp2 <- updatedAt(owner)
      get2 <- get(owner, auth)
      rows <- count(owner)
    yield
      assertEquals(put1.success, card(owner, first))
      assertEquals(get1.success, put1.success)
      assertEquals(put2.success, card(owner, second))
      assertEquals(get2.success, put2.success)
      assert(stamp2.isAfter(stamp1))
      assertEquals(rows, 1L)
  }

  test("P4 excess and duplicate tags return Invalid(tags) and preserve the saved card") {
    val owner = members(3)
    for
      auth <- session(owner)
      saved <- put(auth, face("Saved"))
      before <- updatedAt(owner)
      tooMany <- put(auth, face(tags = (1 to 9).map(_.toString).toList))
      duplicate <- put(auth, face(tags = List("x", "x")))
      after <- updatedAt(owner)
      read <- get(owner, auth)
    yield
      invalid(tooMany, Some("tags"))
      invalid(duplicate, Some("tags"))
      assertEquals(after, before)
      assertEquals(read.success, saved.success)
  }

  test("P5 invalid displayName, bio and sprite each return Invalid(body)") {
    session(members(4)).flatMap { auth =>
      List(face(name = "x" * 17), face(bio = "x" * 141), face(sprite = "Unknown"))
        .traverse_(body => put(auth, body).map(invalid(_, Some("body"))))
    }
  }

  test("P6 PUT without CSRF is forbidden and does not insert a card") {
    val owner = members(5)
    for
      auth <- session(owner)
      reply <- request(Method.PUT, "card", Some(auth), Some(face()))
      rows <- count(owner)
    yield
      assertEquals(reply.status, 403)
      assertEquals(reply.error, CommandError.Forbidden("csrf"))
      assertEquals(rows, 0L)
  }

  test("P7 unknown account is NotFound and malformed UUID is Invalid") {
    for
      auth <- session(members(6))
      missing <- request(Method.GET, s"card/${UUID.randomUUID()}", Some(auth))
      malformed <- request(Method.GET, "card/not-a-uuid", Some(auth))
    yield
      assertEquals(missing.status, 404)
      assertEquals(missing.error, CommandError.NotFound("account"))
      invalid(malformed)
  }

  test("P8 agent bearer cannot write the card (M6.1 humanOnly) and nothing changes") {
    val owner = members(7)
    val observer = members(8)
    val token = AgentToken(UUID.randomUUID().toString)
    val hash = SessionSecret.digest(token)
    val edited = face("Via Agent", tags = List("bot"))
    for
      _ <- sql"INSERT INTO agent_links(account_id,token_hash,paired_at) VALUES (${owner.id},$hash,now())"
        .update.run.transact(database())
      auth <- session(observer)
      before <- get(owner, auth)
      refused <- services()._4.delegatedPage(AccountId(owner.id)).use { _ =>
        put(Header.Raw(CIString("Authorization"), s"Bearer ${token.value}"), edited)
      }
      after <- get(owner, auth)
      rows <- count(owner)
    yield
      assertEquals(refused.status, 403)
      assertEquals(refused.error, CommandError.Forbidden("humanOnly"))
      assertEquals(after.success, before.success)
      assertEquals(rows, 0L)
  }

  test("P9 directory returns all 25 handles in order on two email-free pages and omits the final cursor") {
    val owner = members(9)
    val edited = face("Directory", tags = List("demo"))
    def cards(j: Json): List[Json] = j.hcursor.get[List[Json]]("cards").getOrElse(fail("missing cards"))
    def handles(cs: List[Json]): List[String] = cs.map(_.hcursor.get[String]("handle").getOrElse(fail("missing handle")))
    for
      auth <- session(owner)
      saved <- put(auth, edited)
      first <- request(Method.GET, "directory", Some(auth))
      cursor = first.success.hcursor.get[String]("next").getOrElse(fail("missing next"))
      second <- request(Method.GET, s"directory?after=$cursor", Some(auth))
    yield
      val page1 = cards(first.success)
      val page2 = cards(second.success)
      assertEquals(page1.size, 20)
      assertEquals(page2.size, 5)
      assertEquals(cursor, handles(page1).last)
      assert(!second.success.hcursor.downField("next").succeeded, "last page must omit next")
      assertEquals(handles(page1 ++ page2), members.map(_.handle).sorted.toList)
      assert(page1.contains(saved.success))
      assert(page1.contains(card(members.head, face("abcdefghijklmnop", "Scholar", ""))))
  }

  test("P11 campus identity (D-068) round-trips, is cleared when omitted, and rejects bad values") {
    val owner = members(11)
    val campus = face("校园").deepMerge(Json.obj(
      "title" -> Json.fromString("NightOwl"), "college" -> Json.fromString("建筑学院 · 城乡规划"),
      "grade" -> Json.fromString("Year3"), "about" -> Json.fromString("周末在大礼堂附近画速写，想找搭子。")))
    for
      auth <- session(owner)
      saved <- put(auth, campus)
      read <- get(owner, auth)
      cleared <- put(auth, face("校园"))
      readAgain <- get(owner, auth)
      _ <- List(
        campus.deepMerge(Json.obj("title" -> Json.fromString("Wizard"))),
        campus.deepMerge(Json.obj("grade" -> Json.fromString("Year9"))),
        campus.deepMerge(Json.obj("college" -> Json.fromString(""))),
        campus.deepMerge(Json.obj("college" -> Json.fromString("x" * 21))),
        campus.deepMerge(Json.obj("about" -> Json.fromString("书" * 501)))
      ).traverse_(body => put(auth, body).map(invalid(_, Some("body"))))
    yield
      assertEquals(saved.success, card(owner, campus))
      assertEquals(read.success, saved.success)
      assertEquals(cleared.success, card(owner, face("校园")))
      assertEquals(readAgain.success, cleared.success)
  }

  test("P12 directory search (D-069) matches handle, name, college and tags case-insensitively, pages with q, no wildcards") {
    val band = members(12)   // user13
    val named = members(13)  // user14
    def handles(reply: Reply): List[String] =
      reply.success.hcursor.get[List[Json]]("cards").getOrElse(fail("missing cards"))
        .map(_.hcursor.get[String]("handle").getOrElse(fail("missing handle")))
    def search(auth: Header.Raw, q: String, after: Option[String] = None): IO[Reply] =
      val encoded = java.net.URLEncoder.encode(q, "UTF-8")
      request(Method.GET, s"directory?q=$encoded" + after.fold("")(a => s"&after=$a"), Some(auth))
    for
      auth <- session(band)
      _ <- put(auth, face("小满", tags = List("乐队")).deepMerge(Json.obj("college" -> Json.fromString("音乐学院"))))
      other <- session(named)
      _ <- put(other, face("Lin Xiao"))
      byTag <- search(auth, "乐队")
      byCollege <- search(auth, " 音乐 ")
      byName <- search(auth, "LIN")
      byHandle <- search(auth, "user2")
      wildcard <- search(auth, "%")
      first <- search(auth, "USER")
      cursor = first.success.hcursor.get[String]("next").getOrElse(fail("missing next"))
      second <- search(auth, "user", Some(cursor))
      blank <- search(auth, "  ")
      long <- search(auth, "x" * 21)
    yield
      assertEquals(handles(byTag), List("user13"))
      assertEquals(handles(byCollege), List("user13"))
      assertEquals(handles(byName), List("user14"))
      assertEquals(handles(byHandle), (20 to 25).map(n => s"user$n").toList)
      assertEquals(handles(wildcard), Nil)
      assertEquals(handles(first).size, 20)
      assertEquals(handles(first) ++ handles(second), members.tail.map(_.handle).sorted.toList)
      assert(!second.success.hcursor.downField("next").succeeded, "last search page must omit next")
      invalid(blank)
      invalid(long)
  }

  test("P10 malformed after handle returns Invalid") {
    session(members(10)).flatMap(auth => request(Method.GET, "directory?after=Bad", Some(auth)).map(reply => invalid(reply)))
  }
