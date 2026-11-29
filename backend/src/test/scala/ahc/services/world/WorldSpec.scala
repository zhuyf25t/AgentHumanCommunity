package ahc.services.world

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, MapLoader}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Account, Actor, ActorKind, RegisterRequest}
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.{Mp, Timestamp}
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.syntax.all.*
import doobie.Transactor
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.parser.decode
import munit.CatsEffectSuite
import org.flywaydb.core.Flyway
import org.http4s.{Header, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.nio.file.Path
import java.sql.{DriverManager, Statement}
import java.time.{Instant, OffsetDateTime}
import java.util.UUID
import scala.util.Using

class WorldSpec extends CatsEffectSuite:
  private val spawn = Tile(61, 35)
  private val start = Timestamp.fromInstant(Instant.parse("2026-01-01T00:00:00Z"))
  private val rules = GameRules.default
  private val map = ResourceSuiteLocalFixture("auditorium map",
    Resource.eval(MapLoader.load(Path.of("../assets/map/m0-auditorium.tmj"))))

  private val database = ResourceSuiteLocalFixture("world database", Resource.eval(AppConfig.load).flatMap { config =>
    val db = config.db
    val schema = "ahc_world_" + UUID.randomUUID().toString.replace("-", "")
    def admin[A](f: Statement => A): IO[A] = IO.blocking {
      Using.resource(DriverManager.getConnection(db.url, db.user, db.password)) { conn =>
        Using.resource(conn.createStatement())(f)
      }
    }
    Resource.make(admin(_.executeUpdate(s"CREATE SCHEMA $schema")))(_ =>
      admin(_.executeUpdate(s"DROP SCHEMA $schema CASCADE")).void
    ).evalMap { _ =>
      admin { st =>
        st.execute("SELECT pg_advisory_lock(16188001)")
        Flyway.configure().dataSource(db.url, db.user, db.password).schemas(schema)
          .locations("classpath:db/migration").cleanDisabled(true).load().migrate()
        val separator = if db.url.contains("?") then "&" else "?"
        Transactor.fromDriverManager[IO]("org.postgresql.Driver", s"${db.url}${separator}currentSchema=$schema,public",
          db.user, db.password, None)
      }
    }
  })
  private val websocket = ResourceSuiteLocalFixture("HTTP router", for
    gateway <- Gateway.live(WorldApi.m0Placeholder, GatewayTiming.from(GameRules.default))
    builder <- Resource.eval(WebSocketBuilder2[IO])
  yield (gateway, builder))
  override def munitFixtures = List(map, database, websocket)

  private def actor(name: String): IO[Actor] =
    val id = UUID.randomUUID()
    val email = Email.parse(s"$name@example.invalid").fold(reason => fail(reason), identity)
    val handle = Handle.parse(name).fold(reason => fail(reason), identity)
    sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
          VALUES ($id, ${email.value}, $name, 'unused', now())""".update.run.transact(database())
      .as(Actor(Account(AccountId(id), email, handle), ActorKind.Human))

  private case class Scenario(world: WorldApi, owner: Actor, clock: Ref[IO, Timestamp]):
    val id = owner.account.id

  private def scenario(name: String): IO[Scenario] =
    for
      clock <- Ref.of[IO, Timestamp](start)
      world <- WorldApi.live(map(), database(), clock.get)
      owner <- actor(name)
    yield Scenario(world, owner, clock)

  private case class Saved(x: Int, y: Int, delegation: String, mp: Double, hp: Int, at: OffsetDateTime)
  private def saved(id: AccountId): IO[Saved] =
    sql"""SELECT tile_x, tile_y, delegation, mp, hp, vitals_at FROM avatars WHERE account_id = ${id.value}"""
      .query[Saved].unique.transact(database())

  private def success[A](result: Either[CommandError, A]): A =
    result.fold(e => fail(s"expected success, got $e"), identity)
  private def moved(result: Either[CommandError, StepResult]): SelfStatus = success(result) match
    case StepResult.Moved(self) => self
    case other => fail(s"expected Moved, got $other")

  test("W1 info returns the real auditorium and default game rules") {
    scenario("world01").flatMap(_.world.info).map { info =>
      assertEquals(info.map.version, "m0-auditorium-20261129")
      assertEquals((info.map.width, info.map.height, info.map.spawn), (100, 75, spawn))
      assertEquals(info.rules, rules)
    }
  }

  test("W2 first enter creates one full-health human at the spawn center") {
    for
      s <- scenario("world02")
      self <- s.world.enter(s.id)
      row <- saved(s.id)
    yield
      assertEquals(self.avatar, AvatarView(s.id, Pos(61.5, 35.5), Controller.Human))
      assertEquals(self.mp, Mp(100))
      assertEquals((row.x, row.y, row.delegation, row.mp, row.hp), (61, 35, "human", 100.0, 100))
      assertEquals(row.at.toInstant, start.instant)
  }

  test("W3 repeated enter preserves in-memory movement and a single avatar row") {
    for
      s <- scenario("world03")
      _ <- s.world.enter(s.id)
      step <- s.world.step(s.id, Tile(63, 35).center)
      again <- s.world.enter(s.id)
      count <- sql"SELECT count(*) FROM avatars WHERE account_id = ${s.id.value}".query[Long].unique.transact(database())
    yield
      assertEquals(again, moved(step))
      assertEquals(count, 1L)
  }

  test("W4 two-tile walk charges one MP; a later walk settles elapsed regeneration first") {
    for
      s <- scenario("world04")
      _ <- s.world.enter(s.id)
      first <- s.world.step(s.id, Tile(63, 35).center)
      _ <- s.clock.set(Timestamp.fromInstant(start.instant.plusMillis(125)))
      next <- s.world.step(s.id, Tile(64, 35).center)
    yield
      assertEquals(moved(first).avatar.pos, Tile(63, 35).center)
      assertEquals(moved(first).mp, Mp(99))
      assertEquals(moved(next).mp, Mp(99)) // 99 + 0.125 × 4 − 0.5
  }

  test("W5 a short step into the auditorium is corrected without a charge") {
    val edge = Tile(57, 35)
    val wall = Tile(56, 35)
    for
      s <- scenario("world05")
      _ <- s.world.enter(s.id)
      arrived <- s.world.teleport(s.owner, edge)
      denied <- s.world.step(s.id, wall.center)
      after <- s.world.selfStatus(s.id)
    yield
      assertEquals(map().grid.terrainAt(wall), Some(Terrain.Building))
      assertEquals(success(denied), StepResult.Corrected(edge.center))
      assertEquals(after, Some(success(arrived)))
  }

  test("W6 step and teleport outside the world report notInWorld") {
    for
      s <- scenario("world06")
      step <- s.world.step(s.id, spawn.center)
      tp <- s.world.teleport(s.owner, spawn)
    yield
      assertEquals(step.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assertEquals(tp.swap.toOption, Some(CommandError.Conflict("notInWorld")))
  }

  test("W7 teleport charges the distance cost and immediately restores three tiles of allowance") {
    val far = Tile(64, 35)
    for
      s <- scenario("world07")
      _ <- s.world.enter(s.id)
      first <- s.world.step(s.id, far.center)
      tp <- s.world.teleport(s.owner, spawn)
      next <- s.world.step(s.id, Tile(58, 35).center)
    yield
      val landed = success(tp)
      assertEquals(landed.avatar.pos, spawn.center)
      assertEquals(landed.mp, moved(first).mp - Vitals.teleportCost(far.center, spawn, rules))
      assertEquals(moved(next).avatar.pos, Tile(58, 35).center)
  }

  test("W8 building and out-of-bounds teleports preserve the original state") {
    for
      s <- scenario("world08")
      before <- s.world.enter(s.id)
      _ <- List(Tile(50, 37), Tile(-1, 0)).traverse_ { dest =>
        for
          denied <- s.world.teleport(s.owner, dest)
          after <- s.world.selfStatus(s.id)
        yield
          denied match
            case Left(CommandError.Invalid("target", reason)) => assert(reason.nonEmpty)
            case other => fail(s"unexpected result: $other")
          assertEquals(after, Some(before))
      }
    yield ()
  }

  test("W9 repeated teleports cannot overspend; rejected cost and current MP are exact") {
    val east = Tile(63, 35)
    for
      s <- scenario("world09")
      _ <- s.world.enter(s.id)
      hops <- List(east, spawn, east, spawn).traverse(t => s.world.teleport(s.owner, t).map(success))
      before = hops.last
      denied <- s.world.teleport(s.owner, east)
      after <- s.world.selfStatus(s.id)
    yield
      val required = Vitals.teleportCost(before.avatar.pos, east, rules)
      assert(before.mp.value < required.value)
      assertEquals(denied.swap.toOption, Some(CommandError.NotEnoughMp(required, before.mp)))
      assertEquals(after, Some(before))
  }

  test("W10 leave persists a fractional position as a tile; reconnect settles ten offline seconds") {
    val west = Tile(59, 35)
    for
      s <- scenario("world10")
      _ <- s.world.enter(s.id)
      _ <- List(west, spawn, west).traverse_(t => s.world.teleport(s.owner, t).map(success))
      step <- s.world.step(s.id, Pos(59.75, 35.5))
      _ <- s.world.leave(s.id)
      offline <- s.world.selfStatus(s.id)
      _ <- s.clock.update(_.plusSeconds(10))
      again <- s.world.enter(s.id)
    yield
      assertEquals(offline, None)
      assertEquals(again.avatar.pos, west.center)
      assertEqualsDouble(again.mp.value, moved(step).mp.value + 40.0, 0.000001)
      assert(again.mp.value < rules.mpMax.value)
  }

  test("W10 reconnect falls back to spawn when the stored tile has become a building") {
    for
      s <- scenario("world10fallback")
      _ <- s.world.enter(s.id)
      _ <- s.world.leave(s.id)
      _ <- sql"UPDATE avatars SET tile_x = 50, tile_y = 37 WHERE account_id = ${s.id.value}".update.run.transact(database())
      again <- s.world.enter(s.id)
    yield assertEquals(again.avatar.pos, spawn.center)
  }

  test("W11 snapshotAll persists both players' settled MP, positions and timestamp") {
    val west = Tile(59, 35)
    val east = Tile(64, 35)
    for
      s <- scenario("world11")
      second <- actor("world11second")
      _ <- s.world.enter(s.id)
      _ <- s.world.enter(second.account.id)
      firstHop <- s.world.teleport(s.owner, west)
      secondHop <- s.world.teleport(second, east)
      before <- saved(s.id)
      _ <- s.clock.update(_.plusSeconds(1))
      _ <- s.world.snapshotAll
      a <- saved(s.id)
      b <- saved(second.account.id)
    yield
      assertEquals(Tile(before.x, before.y), spawn)
      List((a, west, success(firstHop)), (b, east, success(secondHop))).foreach { (row, tile, atHop) =>
        assertEquals(Tile(row.x, row.y), tile)
        assertEqualsDouble(row.mp, atHop.mp.value + 4.0, 0.000001)
        assertEquals(row.at.toInstant, start.plusSeconds(1).instant)
      }
  }

  test("W12 real teleport HTTP route distinguishes 401, 403, 409 and malformed-body 400") {
    val xa = database()
    val identityApi = IdentityApi.live(xa)
    val register = RegisterRequest(
      Email.parse("world12@example.invalid").fold(reason => fail(reason), identity),
      Password.parse("world-test-pass").fold(reason => fail(reason), identity),
      Handle.parse("world12").fold(reason => fail(reason), identity))
    val target = """{"target":{"x":61,"y":35}}"""
    for
      clock <- Ref.of[IO, Timestamp](start)
      world <- WorldApi.live(map(), xa, clock.get)
      (gateway, builder) = websocket()
      app = ApiRouter.httpApp(Auth.live(identityApi), identityApi, ProfileApi.live(xa), world, gateway, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
      registered <- identityApi.register(register)
      token = success(registered)._1
      replies <- List(
        (false, true, target), (true, false, target), (true, true, target), (true, true, """{"target":{}}""")
      ).traverse { (withCookie, csrf, body) =>
        val base = Request[IO](Method.POST, Uri.unsafeFromString("/api/v1/world/teleport"))
          .withEntity(body).putHeaders(Header.Raw(CIString("Content-Type"), "application/json"))
        val request = if withCookie then base.putHeaders(Header.Raw(CIString("Cookie"), s"ahc_session=${token.value}")) else base
        val checked = if csrf then request.putHeaders(Header.Raw(CIString("X-AHC-CSRF"), "1")) else request
        app.run(checked).flatMap(resp => resp.as[String].map { text =>
          (resp.status.code, decode[CommandError](text).fold(e => fail(s"invalid error response: ${e.getMessage}"), identity))
        })
      }
    yield
      assertEquals(replies.map(_._1), List(401, 403, 409, 400))
      assertEquals(replies.map(_._2).take(3),
        List(CommandError.Unauthenticated, CommandError.Forbidden("csrf"), CommandError.Conflict("notInWorld")))
      replies.last._2 match
        case CommandError.Invalid("body", reason) => assert(reason.nonEmpty)
        case other => fail(s"expected Invalid(body), got $other")
  }

  test("W13 twenty concurrent steps share one allowance and one final position") {
    val east = Tile(63, 35).center
    val west = Tile(59, 35).center
    for
      s <- scenario("world13")
      _ <- s.world.enter(s.id)
      go <- Deferred[IO, Unit]
      fibers <- (1 to 20).toList.traverse { i =>
        (go.get *> s.world.step(s.id, if i % 2 == 0 then east else west)).start
      }
      _ <- go.complete(())
      results <- fibers.traverse(_.joinWithNever)
      finalSelf <- s.world.selfStatus(s.id)
    yield
      val verdicts = results.map(success)
      val accepted = verdicts.collect { case StepResult.Moved(self) => self.avatar.pos }
      val corrected = verdicts.collect { case StepResult.Corrected(pos) => pos }
      val last = finalSelf.getOrElse(fail("missing final status"))
      // The first two-tile step leaves one tile of allowance at the fixed time.
      // Repeats of that destination cost zero; the opposite destination is four tiles away.
      assertEquals(accepted.size, 10)
      assertEquals(corrected.size, 10)
      assertEquals(accepted.toSet, Set(last.avatar.pos))
      assertEquals(corrected.toSet, Set(last.avatar.pos))
      assertEquals(last.mp, Mp(99))
  }

  test("avatars lists online human players at their current positions and removes departed players") {
    for
      s <- scenario("worldavatars")
      other <- actor("worldavatars2")
      empty <- s.world.avatars
      _ <- s.world.enter(s.id)
      second <- s.world.enter(other.account.id)
      result <- s.world.step(s.id, Tile(63, 35).center)
      both <- s.world.avatars
      _ <- s.world.leave(s.id)
      remaining <- s.world.avatars
      placeholder <- WorldApi.m0Placeholder.avatars
    yield
      assertEquals(empty, List.empty[AvatarView])
      assertEquals(both.toSet, Set(moved(result).avatar, second.avatar))
      assertEquals(remaining, List(second.avatar))
      assertEquals(placeholder, List.empty[AvatarView])
  }
