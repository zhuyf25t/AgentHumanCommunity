package ahc.services.world

import ahc.services.agent.api.AgentApi
import ahc.Load
import ahc.Main
import ahc.infrastructure.{ApiRouter, Auth, TestDatabase, MapLoader}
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
import doobie.implicits.*
import doobie.postgres.implicits.*
import io.circe.parser.decode
import munit.CatsEffectSuite
import org.http4s.{Header, Method, Request, Uri}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString

import java.nio.file.Path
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

  private val database = ResourceSuiteLocalFixture("world database", TestDatabase.isolated)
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
    def advance(ms: Long): IO[Unit] =
      clock.update(at => Timestamp.fromInstant(at.instant.plusMillis(ms))) *> world.advance
    def walk(dir: Facing): IO[SelfStatus] = for
      result <- world.walk(id, dir)
      _ = moved(result)
      _ <- advance(250)
      self <- world.selfStatus(id)
    yield self.getOrElse(fail("missing avatar after completed walk"))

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
  private def moved(result: Either[CommandError, WalkResult]): SelfStatus = success(result) match
    case WalkResult.Accepted(self) => self
    case other => fail(s"expected Moved, got $other")

  test("059 repel requires a present Human pilot, an Agent target in sight within three tiles and sufficient MP") {
    val origin = Tile(3, 3)
    val obstacle = Tile(4, 3)
    val grid = WalkGrid.from(10, 8, Vector.tabulate(80)(i =>
      if i == obstacle.y * 10 + obstacle.x then Terrain.Building else Terrain.Grass)).toOption.get
    for
      world <- WorldApi.live(LoadedMap(map().meta.copy(spawn = origin), grid), database(), IO.pure(start))
      owner <- actor("repel_rules")
      other <- actor("repel_victim")
      target = other.account.id
      absent <- world.repel(owner, target)
      _ <- world.enter(owner.account.id) *> world.enter(target)
      human <- world.repel(owner, target)
      _ <- world.setDelegation(target, ActorKind.Agent)
      agent <- world.repel(owner.copy(via = ActorKind.Agent), target)
      _ <- world.setDelegation(owner.account.id, ActorKind.Agent)
      delegated <- world.repel(owner, target)
      _ <- world.setDelegation(owner.account.id, ActorKind.Human)
      pilot = other.copy(via = ActorKind.Agent)
      _ <- world.teleport(pilot, Tile(5, 3)).map(success)
      occluded <- world.repel(owner, target)
      _ <- world.teleport(pilot, Tile(3, 7)).map(success)
      far <- world.repel(owner, target)
      _ <- world.teleport(pilot, Tile(3, 6)).map(success)
      boundary <- world.repel(owner, target).map(success)
      _ <- world.spend(owner.account.id, Mp(85)).map(success)
      poor <- world.repel(owner, target)
      hp <- world.selfStatus(target)
      balance <- world.selfStatus(owner.account.id)
    yield
      assertEquals(absent.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assertEquals(human.swap.toOption, Some(CommandError.Forbidden("humanTarget")))
      assertEquals(agent.swap.toOption, Some(CommandError.Forbidden("humanOnly")))
      assertEquals(delegated.swap.toOption, Some(CommandError.Forbidden("delegatedToAgent")))
      assertEquals(List(occluded, far).map(_.swap.toOption), List.fill(2)(Some(CommandError.OutOfRange(3))))
      assertEquals(boundary.controller, Controller.Agent(WorldTypes.Hp(75)))
      assertEquals(poor.swap.toOption, Some(CommandError.NotEnoughMp(rules.repelCost, Mp(5))))
      assertEquals(hp.map(_.avatar), Some(boundary))
      assertEquals(balance.map(_.mp), Some(Mp(5)))
  }

  test("059 four hits reset the body at the nearest free spawn, preserve cooldown on re-entry, and allow movement") {
    for
      s <- scenario("repel_sender")
      victim <- actor("repel_target")
      target = victim.account.id
      _ <- s.world.enter(s.id) *> s.world.enter(target) *> s.world.setDelegation(target, ActorKind.Agent)
      _ <- s.world.setBody(target, BodyMode.SeekCrowd, None, None).map(success)
      first <- s.world.repel(s.owner, target).map(success)
      _ <- s.clock.update(_.plusSeconds(10))
      regrown <- s.world.selfStatus(target)
      _ <- s.clock.update(_.plusSeconds(1000))
      hits <- List.fill(4)(()).traverse(_ => s.world.repel(s.owner, target).map(success))
      result <- s.world.selfStatus(target)
      idle <- s.world.bodyMode(target)
      _ <- s.world.leave(target)
      offline <- s.world.checkSocial(target)
      back <- s.world.enter(target)
      moveTile = List(Facing.N, Facing.E, Facing.S, Facing.W).map(back.avatar.tile.next)
        .find(t => t != spawn && map().grid.isWalkable(t)).get
      moved <- s.world.moveTo(victim.copy(via = ActorKind.Agent), moveTile)
      _ <- s.advance(250)
      arrived <- s.world.selfStatus(target)
      _ <- s.clock.set(start.plusSeconds(1309))
      before <- s.world.checkSocial(target)
      _ <- s.clock.set(start.plusSeconds(1310))
      restored <- s.world.checkSocial(target)
      expired <- s.world.selfStatus(target)
    yield
      val until = start.plusSeconds(1310)
      assertEquals(first.controller, Controller.Agent(WorldTypes.Hp(75)))
      assertEquals(regrown.map(_.avatar.controller), Some(Controller.Agent(WorldTypes.Hp(76))))
      assertEquals(hits.map(_.controller), List(75, 50, 25, 100).map(n => Controller.Agent(WorldTypes.Hp(n))))
      assertEquals(result.flatMap(_.socialCooldownUntil), Some(until))
      assertEquals(back.socialCooldownUntil, Some(until))
      assertEquals(back.avatar.tile.distanceTo(spawn), 1.0)
      assertEquals(idle, BodyMode.Idle)
      assertEquals(List(offline, before), List.fill(2)(Left(CommandError.Cooldown(until))))
      assert(moved.isRight)
      assertEquals(arrived.map(_.avatar.tile), Some(moveTile))
      assert(restored.isRight && expired.flatMap(_.socialCooldownUntil).isEmpty)
  }

  test("059 cooldown rejects acquaintance, circle creation, circle and group invites, and chat until the expiry instant") {
    import ahc.services.chat.api.{ChatApi, ConversationAccess}
    import ahc.services.chat.objects.SendRequest
    import ahc.services.chat.objects.ChatTypes.MessageBody
    import ahc.services.social.api.SocialApi
    import ahc.services.social.objects.*
    import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId, GroupId}
    import ahc.shared.SharedTypes.IdempotencyKey
    def key = IdempotencyKey(UUID.randomUUID())
    for
      s <- scenario("repel_social")
      victim <- actor("repel_friend")
      other <- actor("repel_peer")
      id = victim.account.id
      _ <- List(s.id, id, other.account.id).traverse_(s.world.enter)
      internal = ChatApi.live(database(), ConversationAccess.denyAll, s.clock.get)
      social <- SocialApi.live(database(), internal, s.world, s.clock.get)
      chat = ChatApi.live(database(), social.access, s.clock.get)
      _ <- social.acquaint(victim, AcquaintRequest(s.id, key)).map(success)
      friends <- social.respond(s.owner, RespondRequest(id, InvitationSubject.Acquaint, true)).map(success)
      send = SendRequest(friends.friends.head.conversation, MessageBody.parse("hello").toOption.get, key)
      draw = CircleCreateRequest(ChannelName.parse("冷却").toOption.get, key)
      greet = AcquaintRequest(other.account.id, key)
      _ <- s.world.setDelegation(id, ActorKind.Agent)
      _ <- List.fill(4)(()).traverse_(_ => s.world.repel(s.owner, id).map(success))
      agent = victim.copy(via = ActorKind.Agent)
      denied <- List(social.acquaint(agent, greet).map(_.void), social.createCircle(agent, draw).map(_.void),
        social.inviteCircle(agent, CircleInviteRequest(CircleId(UUID.randomUUID()), s.id, key)).map(_.void),
        social.inviteGroup(victim, GroupInviteRequest(GroupId(UUID.randomUUID()), s.id)).map(_.void),
        chat.send(agent, send).map(_.void)).sequence
      _ <- s.clock.set(start.plusSeconds(rules.knockoutCooldownSec))
      message <- chat.send(agent, send)
      invitation <- social.acquaint(agent, greet)
      circle <- social.createCircle(agent, draw)
    yield
      assertEquals(denied, List.fill(5)(Left(CommandError.Cooldown(start.plusSeconds(rules.knockoutCooldownSec)))))
      assert(message.isRight && invitation.isRight && circle.isRight)
  }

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
      assertEquals(self.avatar, AvatarView(s.id, spawn, Facing.S, Controller.Human))
      assertEquals(self.mp, Mp(100))
      assertEquals((row.x, row.y, row.delegation, row.mp, row.hp), (61, 35, "human", 100.0, 100))
      assertEquals(row.at.toInstant, start.instant)
  }

  test("W3 repeated enter preserves in-memory movement and a single avatar row") {
    for
      s <- scenario("world03")
      _ <- s.world.enter(s.id)
      step <- s.world.walk(s.id, Facing.E)
      again <- s.world.enter(s.id)
      count <- sql"SELECT count(*) FROM avatars WHERE account_id = ${s.id.value}".query[Long].unique.transact(database())
    yield
      assertEquals(again, moved(step))
      assertEquals(count, 1L)
  }

  test("W4 walking charges on arrival and settles regeneration before the next charge") {
    for
      s <- scenario("world04")
      _ <- s.world.enter(s.id)
      first <- s.walk(Facing.E)
      next <- s.walk(Facing.E)
    yield
      assertEquals(first.avatar.tile, spawn.next(Facing.E))
      assertEquals(next.avatar.tile, spawn.next(Facing.E).next(Facing.E))
      assertEquals(first.mp, Mp(99.5))
      assertEquals(next.mp, Mp(99.5))
  }

  test("W5 a short step into the auditorium is corrected without a charge") {
    val edge = Tile(57, 35)
    val wall = Tile(56, 35)
    for
      s <- scenario("world05")
      _ <- s.world.enter(s.id)
      arrived <- s.world.teleport(s.owner, edge)
      denied <- s.world.walk(s.id, Facing.W)
      after <- s.world.selfStatus(s.id)
    yield
      assertEquals(map().grid.terrainAt(wall), Some(Terrain.Building))
      assertEquals(success(denied), WalkResult.Corrected(Rewind(edge, None)))
      assertEquals(after, Some(success(arrived).copy(avatar = success(arrived).avatar.copy(facing = Facing.W))))
  }

  test("W6 step and teleport outside the world report notInWorld") {
    for
      s <- scenario("world06")
      step <- s.world.walk(s.id, Facing.E)
      tp <- s.world.teleport(s.owner, spawn)
    yield
      assertEquals(step.swap.toOption, Some(CommandError.Conflict("notInWorld")))
      assertEquals(tp.swap.toOption, Some(CommandError.Conflict("notInWorld")))
  }

  test("W7 teleport charges the tile distance and cancels an unfinished walk") {
    for
      s <- scenario("world07")
      _ <- s.world.enter(s.id)
      first <- s.walk(Facing.E)
      _ <- s.world.walk(s.id, Facing.E).map(moved)
      tp <- s.world.teleport(s.owner, spawn).map(success)
      _ <- s.advance(250)
      landed <- s.world.selfStatus(s.id)
    yield
      assertEquals(landed.map(_.avatar.tile), Some(spawn))
      assertEquals(tp.mp, first.mp - Vitals.teleportCost(first.avatar.tile, spawn, rules))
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
      val required = Vitals.teleportCost(before.avatar.tile, east, rules)
      assert(before.mp.value < required.value)
      assertEquals(denied.swap.toOption, Some(CommandError.NotEnoughMp(required, before.mp)))
      assertEquals(after, Some(before))
  }

  test("W10 leave persists the most recently completed tile; reconnect settles ten offline seconds") {
    val west = Tile(59, 35)
    for
      s <- scenario("world10")
      _ <- s.world.enter(s.id)
      _ <- List(west, spawn, west).traverse_(t => s.world.teleport(s.owner, t).map(success))
      step <- s.walk(Facing.E)
      _ <- s.world.leave(s.id)
      offline <- s.world.selfStatus(s.id)
      _ <- s.clock.update(_.plusSeconds(10))
      again <- s.world.enter(s.id)
    yield
      assertEquals(offline, None)
      assertEquals(again.avatar.tile, west.next(Facing.E))
      assertEqualsDouble(again.mp.value, step.mp.value + 40.0, 0.000001)
      assert(again.mp.value < rules.mpMax.value)
  }

  test("W10 reconnect falls back to spawn when the stored tile has become a building") {
    for
      s <- scenario("world10fallback")
      _ <- s.world.enter(s.id)
      _ <- s.world.leave(s.id)
      _ <- sql"UPDATE avatars SET tile_x = 50, tile_y = 37 WHERE account_id = ${s.id.value}".update.run.transact(database())
      again <- s.world.enter(s.id)
    yield assertEquals(again.avatar.tile, spawn)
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

  test("W13 eighteen concurrent walks: one active step plus four queued; every sixth floods and stops in place (066)") {
    for
      s <- scenario("world13")
      _ <- s.world.enter(s.id)
      results <- List.fill(18)(s.world.walk(s.id, Facing.E)).parSequence
      _ <- s.advance(2000)
      finalSelf <- s.world.selfStatus(s.id)
    yield
      val outcomes = results.map(success)
      val accepted = outcomes.collect { case WalkResult.Accepted(self) => self }
      assertEquals(outcomes.count(_.isInstanceOf[WalkResult.Corrected]), 3)
      assertEquals(accepted.map(_.avatar.tile).distinct, List(spawn))
      assertEquals(finalSelf.map(_.avatar.tile), Some(spawn))
  }

  test("avatars lists online human players at their current positions and removes departed players") {
    for
      s <- scenario("worldavatars")
      other <- actor("worldavatars2")
      empty <- s.world.avatars
      _ <- s.world.enter(s.id)
      second <- s.world.enter(other.account.id)
      result <- s.world.walk(s.id, Facing.E)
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
        mark <- a.walk(Facing.E)
        walk = (first: Int) => (first until first + 10).toList.traverse_ { i =>
          val dir = if i % 2 == 1 then Facing.E else Facing.W
          a.world.walk(b, dir).map(moved) *> a.advance(250)
        }.timeout(500.millis)
        _ <- whileWriteBlocked(a.id, a.world.leave(a.id))(walk(1))
        offline <- a.world.selfStatus(a.id)
        _ <- a.world.leave(a.id)
        updates <- sql"SELECT count(*) FROM c1_avatar_updates WHERE account_id = ${a.id.value}".query[Long].unique.transact(database())
        row <- saved(a.id)
        restored <- a.world.enter(a.id)
        _ <- a.world.walk(a.id, Facing.E).map(moved)
        _ <- whileWriteBlocked(a.id, a.world.snapshotAll)(walk(11))
        lastB <- a.world.selfStatus(b)
      yield
        assertEquals(offline, None)
        assertEquals(updates, 1L)
        assertEquals(Tile(row.x, row.y), mark.avatar.tile)
        assertEqualsDouble(row.mp, mark.mp.value, 1e-9)
        assertEquals(restored.avatar.tile, mark.avatar.tile)
        assertEquals(lastB.map(_.avatar.tile), Some(spawn.next(Facing.N)))
    }
  }

  test("C2 one account's concurrent enter, twenty steps, teleport and leave have a legal serial result") {
    val target = Tile(62, 35)
    val absent = CommandError.Conflict("notInWorld")
    for
      a <- scenario("c2_serial")
      initial <- a.world.enter(a.id)
      go <- Deferred[IO, Unit]
      entering = go.get *> a.world.enter(a.id)
      walking = (1 to 20).toList.parTraverse(_ => go.get *> a.world.walk(a.id, Facing.E))
      jumping = go.get *> a.world.teleport(a.owner, target)
      leaving = go.get *> a.world.leave(a.id)
      raced <- (entering, walking, jumping, leaving, go.complete(())).parTupled.timeout(5.seconds)
      (entered, steps, jump, _, _) = raced
      online <- a.world.selfStatus(a.id)
      persisted <- saved(a.id)
    yield
      val accepted = steps.collect { case Right(WalkResult.Accepted(status)) => status }
      // 066: more than one active step plus four queued is flooding; those walks stop in place with a rewind.
      val rewound = steps.collect { case Right(WalkResult.Corrected(rewind)) => rewind }
      assertEquals(steps.count(_.isLeft) + accepted.size + rewound.size, 20)
      assert(steps.collect { case Left(e) => e }.forall(_ == absent))
      val legalTiles = Set(spawn, target)
      assert(accepted.forall(s => legalTiles(s.avatar.tile)))
      assert(rewound.forall(r => legalTiles(r.tile)))
      assert(legalTiles(entered.avatar.tile))
      val jumped = jump.fold(err => { assertEquals(err, absent); None }, Some(_))
      val finalTile = jumped.fold(spawn)(_ => target)
      val finalMp = jumped.fold(initial.mp)(_.mp)
      assertEquals(online.map(_.avatar.tile).getOrElse(Tile(persisted.x, persisted.y)), finalTile)
      assertEquals(online.map(_.mp.value).getOrElse(persisted.mp), finalMp.value)
      assert(legalTiles(Tile(persisted.x, persisted.y)))
  }

  test("C5 fifty real accounts enter and take 1000 accepted steps while PostgreSQL snapshots run in five seconds".tag(Load)) {
    val players = (1 to 50).toList.map(i => (UUID.randomUUID(), s"c5_player_$i", if i % 2 == 0 then 1 else -1))
    val warmupPlayers = (1 to 10).toList.map(i => (UUID.randomUUID(), s"c5_warmup_$i", if i % 2 == 0 then 1 else -1))
    type Player = (UUID, String, Int)
    val starts = (for
      y <- 0 until map().grid.height
      x <- 0 until map().grid.width by 3
      t = Tile(x, y) if map().grid.isWalkable(t) && map().grid.isWalkable(t.next(Facing.E))
    yield t).take(50).toList

    def provision(batch: List[Player]): IO[Unit] =
      val now = start.instant.atOffset(java.time.ZoneOffset.UTC)
      batch.zip(starts).traverse_ { case ((id, name, _), tile) =>
        val email = name + "@example.invalid"
        sql"""INSERT INTO accounts(id,email,handle,password_hash,created_at)
              VALUES ($id,$email,$name,'unused',now())""".update.run *>
          sql"""INSERT INTO avatars(account_id,tile_x,tile_y,delegation,mp,hp,vitals_at)
                VALUES ($id,${tile.x},${tile.y},'human',100,100,$now)""".update.run
      }.transact(database())

    def runBatch(world: WorldApi, clock: Ref[IO, Timestamp], batch: List[Player]): IO[List[SelfStatus]] =
      val ids = batch.map(p => AccountId(p._1))
      def walk(steps: Range): IO[Unit] = steps.toList.traverse_ { i =>
        val dir = if i % 2 == 1 then Facing.E else Facing.W
        ids.parTraverse_(id => world.walk(id, dir).map(moved)) *>
          clock.update(t => Timestamp.fromInstant(t.instant.plusMillis(250))) *> world.advance
      }
      for
        _ <- ids.parTraverse_(world.enter)
        _ <- walk(1 to 10)
        _ <- whileWriteBlocked(ids.head, world.snapshotAll)(walk(11 to 20))
        last <- ids.parTraverse(id => world.selfStatus(id).map(_.get))
      yield last

    for
      // Account provisioning is outside the five-second window; the real avatar enters are inside.
      _ <- provision(players)
      clock <- Ref.of[IO, Timestamp](start)
      world <- WorldApi.live(map(), database(), clock.get)
      warmup = provision(warmupPlayers) *> runBatch(world, clock, warmupPlayers) *>
        warmupPlayers.parTraverse_((id, _, _) => world.leave(AccountId(id)))
      warmupRun <- warmup.timeout(30.seconds).timed
      workload = runBatch(world, clock, players)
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
        assertEquals(tile, s.avatar.tile)
        assertEqualsDouble(mp, s.mp.value, 1e-9)
        assertEqualsDouble(mp, 99.5, 1e-9)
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
