package ahc.services.world

import ahc.services.agent.api.AgentApi
import ahc.Load
import ahc.Main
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
import scala.concurrent.duration.*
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
      services <- Main.chatAndSocial(xa, world)
      (chat, social) = services
      app = ApiRouter.httpApp(Auth.live(identityApi, gateway), identityApi, ProfileApi.live(xa), world, gateway,
        chat, social, AgentApi.unavailable, cookieSecure = false, publicOrigin = "http://localhost:5173")(builder)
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

  /** Keep a real database row locked while observing a writer from a different connection. */
  private def holdAvatarRow(id: AccountId): Resource[IO, Int] =
    val xa = database()
    xa.connect(xa.kernel).flatMap { conn =>
      Resource.make(IO.blocking {
        conn.setAutoCommit(false)
        Using.resource(conn.prepareStatement("SELECT pg_backend_pid() FROM avatars WHERE account_id = ? FOR UPDATE")) { st =>
          st.setObject(1, id.value)
          Using.resource(st.executeQuery()) { rows =>
            require(rows.next(), "missing avatar to lock")
            rows.getInt(1)
          }
        }
      })(_ => IO.blocking(conn.rollback()))
    }

  private def whileWriteBlocked[A](id: AccountId, write: IO[Unit])(check: IO[A]): IO[A] =
    def waitForUpdate(holder: Int): IO[Unit] =
      sql"""SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND state = 'active'
                AND query ILIKE '%avatars%' AND query ILIKE '%UPDATE%' AND $holder = ANY(pg_blocking_pids(pid))
            )""".query[Boolean].unique.transact(database()).flatMap {
        case true => IO.unit
        case false => IO.sleep(10.millis) *> waitForUpdate(holder)
      }
    Deferred[IO, Unit].flatMap { begin =>
      // The row-lock resource releases before we join/cancel the writer, even if a check fails.
      Resource.make((begin.get *> write).start)(_.cancel).use { writer =>
        holdAvatarRow(id).use { holder =>
          begin.complete(()) *> waitForUpdate(holder).timeout(4.seconds) *> check
        }.flatTap(_ => writer.joinWithNever.timeout(4.seconds))
      }
    }

  private val recordC1Updates: Resource[IO, Unit] =
    val install =
      sql"CREATE TABLE c1_avatar_updates (account_id uuid NOT NULL)".update.run *>
        sql"""CREATE FUNCTION c1_record_update() RETURNS trigger LANGUAGE plpgsql AS
              'BEGIN INSERT INTO c1_avatar_updates VALUES (NEW.account_id); RETURN NULL; END;'""".update.run *>
        sql"""CREATE TRIGGER c1_after_update AFTER UPDATE ON avatars
              FOR EACH ROW EXECUTE FUNCTION c1_record_update()""".update.run
    val uninstall =
      sql"DROP TRIGGER c1_after_update ON avatars".update.run *>
        sql"DROP FUNCTION c1_record_update()".update.run *>
        sql"DROP TABLE c1_avatar_updates".update.run
    Resource.make(IO.defer(install.transact(database()).void))(_ => uninstall.transact(database()).void)

  test("C1 a blocked leave writes once; B takes ten steps in 500ms during both leave and snapshot writes".tag(Load)) {
    recordC1Updates.use { _ =>
      for
        a <- scenario("c1_blocked")
        b <- actor("c1_walker").map(_.account.id)
        _ <- a.world.enter(a.id) *> a.world.enter(b)
        mark <- a.world.step(a.id, Tile(62, 35).center).map(moved)
        walk = (first: Int) => (first until first + 10).toList.traverse_ { i =>
          val target = Pos(spawn.center.x + i / 10.0, spawn.center.y)
          a.world.step(b, target).map(result => assertEquals(moved(result).avatar.pos, target))
        }.timeout(500.millis)
        _ <- whileWriteBlocked(a.id, a.world.leave(a.id))(walk(1))
        offline <- a.world.selfStatus(a.id)
        _ <- a.world.leave(a.id)
        updates <- sql"SELECT count(*) FROM c1_avatar_updates WHERE account_id = ${a.id.value}".query[Long].unique.transact(database())
        row <- saved(a.id)
        restored <- a.world.enter(a.id)
        _ <- a.world.step(a.id, Tile(63, 35).center).map(moved)
        _ <- whileWriteBlocked(a.id, a.world.snapshotAll)(walk(11))
        lastB <- a.world.selfStatus(b)
      yield
        assertEquals(offline, None)
        assertEquals(updates, 1L)
        assertEquals(Tile(row.x, row.y), mark.avatar.pos.tile)
        assertEqualsDouble(row.mp, mark.mp.value, 1e-9)
        assertEquals(restored, mark)
        assertEquals(lastB.map(_.avatar.pos), Some(Tile(63, 35).center))
    }
  }

  test("C2 one account's concurrent enter, twenty steps, teleport and leave have a legal serial result") {
    val target = Tile(62, 35)
    val east = target.center
    val absent = CommandError.Conflict("notInWorld")
    for
      a <- scenario("c2_serial")
      initial <- a.world.enter(a.id)
      go <- Deferred[IO, Unit]
      entering = go.get *> a.world.enter(a.id)
      walking = (1 to 20).toList.parTraverse(_ => go.get *> a.world.step(a.id, east))
      jumping = go.get *> a.world.teleport(a.owner, target)
      leaving = go.get *> a.world.leave(a.id)
      raced <- (entering, walking, jumping, leaving, go.complete(())).parTupled.timeout(5.seconds)
      (entered, steps, jump, _, _) = raced
      online <- a.world.selfStatus(a.id)
      persisted <- saved(a.id)
    yield
      val afterWalk = initial.copy(avatar = initial.avatar.copy(pos = east),
        mp = Vitals.chargeWalk(initial.mp, initial.avatar.pos.distanceTo(east), rules))
      def jumped(from: SelfStatus): SelfStatus =
        from.copy(avatar = from.avatar.copy(pos = east), mp = from.mp - Vitals.teleportCost(from.avatar.pos, target, rules))
      val walkResults = steps.flatMap {
        case Left(error) => assertEquals(error, absent); Nil
        case Right(StepResult.Moved(status)) => List(status)
        case other => fail(s"unexpected one-tile step: $other")
      }
      val jumpResult = jump.fold(error => { assertEquals(error, absent); None }, Some(_))
      // With fixed time, the first move costs 0.5 MP. All repeats at its destination cost zero.
      // Teleport either takes the first move itself, or charges its base cost at the destination.
      val walkedFirst = walkResults.contains(afterWalk)
      jumpResult.foreach(status => assertEquals(status, jumped(if walkedFirst then afterWalk else initial)))
      val last = jumpResult.getOrElse(if walkedFirst then afterWalk else initial)
      val legal = Set(initial, last) ++ Option.when(walkedFirst)(afterWalk)
      assert(walkResults.forall(s => legal.contains(s) && s.avatar.pos == east && s.mp.value >= 0))
      assert(legal.contains(entered))
      assert(persisted.mp >= 0 && last.mp.value >= 0)
      // If still online, the racing enter reopened the row written by leave. Otherwise leave
      // was last for this account and the stored row must already be the final status.
      online.foreach(status => assertEquals(status, last))
      val storedStatus = if online.isDefined then entered else last
      assertEquals(Tile(persisted.x, persisted.y), storedStatus.avatar.pos.tile)
      assertEqualsDouble(persisted.mp, storedStatus.mp.value, 1e-9)
  }

  test("C5 fifty real accounts enter and take 1000 accepted steps while PostgreSQL snapshots run in five seconds".tag(Load)) {
    val players = (1 to 50).toList.map(i => (UUID.randomUUID(), s"c5_player_$i", if i % 2 == 0 then 1 else -1))
    val warmupPlayers = (1 to 10).toList.map(i => (UUID.randomUUID(), s"c5_warmup_$i", if i % 2 == 0 then 1 else -1))
    type Player = (UUID, String, Int)
    def position(direction: Int, i: Int): Pos = Pos(spawn.center.x + direction * i / 10.0, spawn.center.y)

    def provision(batch: List[Player]): IO[Int] =
      doobie.Update[(UUID, String, String)](
        "INSERT INTO accounts(id,email,handle,password_hash,created_at) VALUES (?, ?, ?, 'unused', now())"
      ).updateMany(batch.map((id, name, _) => (id, s"$name@example.invalid", name))).transact(database())

    def runBatch(world: WorldApi, batch: List[Player]): IO[List[SelfStatus]] =
      def walk(steps: Range): IO[List[SelfStatus]] = batch.parTraverse { (id, _, direction) =>
        steps.toList.traverse { i =>
          val target = position(direction, i)
          world.step(AccountId(id), target).map { result =>
            val status = moved(result)
            assertEquals(status.avatar.pos, target)
            status
          }
        }.map(_.last)
      }
      for
        _ <- batch.parTraverse_((id, _, _) => world.enter(AccountId(id)))
        _ <- walk(1 to 10)
        last <- whileWriteBlocked(AccountId(batch.head._1), world.snapshotAll)(walk(11 to 20))
      yield last

    for
      // Account provisioning is outside the five-second window; the real avatar enters are inside.
      _ <- provision(players)
      world <- WorldApi.live(map(), database(), IO.pure(start))
      warmup = provision(warmupPlayers) *> runBatch(world, warmupPlayers) *>
        warmupPlayers.parTraverse_((id, _, _) => world.leave(AccountId(id)))
      warmupRun <- warmup.timeout(30.seconds).timed
      workload = runBatch(world, players)
      timedRun <- workload.timeout(5.seconds).attempt.timed
      (elapsed, result) = timedRun
      _ <- IO.println(s"C5 timed=${elapsed.toMillis} warmup=${warmupRun._1.toMillis}")
      last <- IO.fromEither(result)
      views <- world.avatars
      // Flush the last accepted positions for the independent persistence check after the workload.
      _ <- world.snapshotAll
      rows <- sql"SELECT account_id, tile_x, tile_y, mp FROM avatars"
        .query[(UUID, Int, Int, Double)].to[List].transact(database())
    yield
      val stored = rows.map((id, x, y, mp) => id -> (Tile(x, y), mp)).toMap
      assertEquals(views.toSet, last.map(_.avatar).toSet)
      assertEquals(last.size, 50)
      last.foreach { s =>
        val (tile, mp) = stored(s.avatar.accountId.value)
        assertEquals(tile, s.avatar.pos.tile)
        assertEqualsDouble(mp, s.mp.value, 1e-9)
        assertEqualsDouble(mp, 99.0, 1e-9)
      }
  }

  test("026 W1 spend debits the online balance and settles regeneration before a later charge") {
    for
      s <- scenario("spend01")
      entered <- s.world.enter(s.id)
      initial <- s.world.spend(s.id, Mp(50)).map(success)
      charged <- s.world.spend(s.id, Mp(15)).map(success)
      current <- s.world.selfStatus(s.id)
      _ <- s.clock.update(_.plusSeconds(1))
      regenerated <- s.world.spend(s.id, Mp(38)).map(success)
    yield
      assertEquals(initial, entered.copy(mp = Mp(50)))
      assertEquals(charged, entered.copy(mp = Mp(35)))
      assertEquals(current, Some(charged))
      assertEquals(regenerated, entered.copy(mp = Mp(1)))
  }

  test("026 W2 spend preserves insufficient MP and rejects an account outside the world") {
    for
      s <- scenario("spend02")
      offline <- s.world.spend(s.id, Mp(1))
      _ <- s.world.enter(s.id)
      before <- s.world.spend(s.id, Mp(90)).map(success)
      denied <- s.world.spend(s.id, Mp(15))
      after <- s.world.selfStatus(s.id)
    yield
      assertEquals(offline.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assertEquals(before.mp, Mp(10))
      assertEquals(denied.swap.toOption, Some(CommandError.NotEnoughMp(Mp(15), Mp(10))))
      assertEquals(after, Some(before))
  }

  test("026 W3 ten concurrent fifteen-MP charges against one full balance admit exactly six") {
    for
      s <- scenario("spend03")
      _ <- s.world.enter(s.id)
      results <- (1 to 10).toList.parTraverse(_ => s.world.spend(s.id, Mp(15)))
      after <- s.world.selfStatus(s.id)
    yield
      assertEquals(results.collect { case Right(self) => self.mp.value }.sorted, List(10d, 25d, 40d, 55d, 70d, 85d))
      assertEquals(results.collect { case Left(error) => error }, List.fill(4)(CommandError.NotEnoughMp(Mp(15), Mp(10))))
      assertEquals(after.map(_.mp), Some(Mp(10)))
  }
