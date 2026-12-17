package services.world

import cats.effect.{Deferred, IO, Resource}
import cats.syntax.all.*
import io.circe.syntax.*
import java.nio.file.{Files, Path}
import scala.concurrent.duration.*
import services.identity.objects.{Actor, SessionIssued}
import services.realtime.objects.PilotLeaseId
import services.system.TestDatabase
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.*
import services.world.objects.*
import services.world.tables.AvatarTable
import services.world.utils.{TerrainGrid, WorldEdit}

/** Real registrations, tab grants and database transactions. World setup only
  * fixes positions and deadlines that otherwise depend on random placement.
  */
final class PortalSpec extends munit.CatsEffectSuite:
  override def munitIOTimeout: FiniteDuration = 120.seconds

  private val db = ResourceSuiteLocalFixture("portal-db", TestDatabase.initialized)
  override def munitFixtures = List(db)

  test("只接受同区、可达、有明确定义的门")(load())
  test("并发争取最后一个入区名额")(enter())
  test("由操作者明确选择可见且四邻的门")(selectDoor())
  test("唯一可站立的入口格有两扇门，目标取自请求指定的门")(chooseEntrance())
  test("落点按四邻可达距离筛选")(land())
  test("过门与占位变更共同提交")(exchange())
  test("室内外离场与片区关闭后重新选区")(exit())

  private type Pilot = (Actor, PilotLeaseId)
  private type Command[A] = APIMessage[Either[CommandError, A]]
  private enum Decision:
    case Commit, Rollback, Cancel

  private def parsed[A](value: Either[String, A]): A = value.fold(msg => fail(msg), identity)
  private val zone = parsed(ZoneId.parse("auditorium"))
  private val garden = parsed(ZoneId.parse("jinchunyuan"))
  private val outdoor = parsed(SceneId.parse("auditorium-outdoor"))
  private val hall = parsed(SceneId.parse("auditorium-hall"))
  private val entrance = Tile(50, 43)
  private val south = Tile(50, 44)
  private val anchor = Tile(5, 8)
  private val back = Tile(5, 9)
  private val stopped = MovementState()
  private val maintenance = CommandError.Conflict(ConflictReason.MaintenanceRequired)
  private val full = CommandError.Conflict(ConflictReason.ZoneFull)
  private val noSpace = CommandError.Conflict(ConflictReason.NoFreeLanding)

  private def ok[A](effect: IO[Either[CommandError, A]]): IO[A] =
    effect.map(_.fold(error => fail(s"Unexpected rejection $error"), identity))

  private def atlas(f: WorldFixture, p: Pilot): IO[AtlasSnapshot] =
    ok(f.tx.run(GetAtlasMessage(p._1)(using f.world, f.realtime)))

  private def entry(
    f: WorldFixture, p: Pilot, expected: WorldRevision, target: ZoneId = zone
  ): Command[AgentGate] =
    EnterWorldMessage(p._1, EnterWorldRequest(target, expected), Some(p._2))(using f.world, f.realtime)

  private def buy(f: WorldFixture, p: Pilot, target: ZoneId = zone): IO[WorldRevision] =
    for
      initial <- atlas(f, p)
      result <- ok(f.tx.run(entry(f, p, initial.revision, target)))
    yield result.presence.revision

  private def portal(
    f: WorldFixture, p: Pilot, expected: WorldRevision, tile: Tile = entrance
  ): Command[SelfStatus] =
    UsePortalMessage(p._1, UsePortalRequest(expected, tile), Some(p._2))(using f.world, f.realtime)

  private def leave(f: WorldFixture, p: Pilot, expected: WorldRevision): IO[AgentGate] =
    ok(f.tx.run(LeaveWorldMessage(p._1, LeaveWorldRequest(expected), Some(p._2))(
      using f.world, f.realtime)))

  private def close(f: WorldFixture): IO[Unit] =
    ok(f.tx.live(CloseZoneMessage(zone)(using f.world, f.social, f.realtime, f.locks, f.tx)))

  private def open(f: WorldFixture): IO[Unit] =
    ok(f.tx.live(OpenZoneMessage(zone)(using f.world, f.social, f.realtime, f.locks, f.tx)))

  private def place(
    f: WorldFixture, p: Pilot, position: OccupantPosition,
    movement: MovementState = MovementState()
  ): IO[Unit] =
    val id = p._1.account.id
    f.world.current.update { case (state, pending) =>
      val avatar = state.online(id)
      val next = avatar.copy(state = avatar.state.copy(position = position, movement = movement))
      (state.copy(online = state.online.updated(id, next)), pending)
    }

  private def count(snapshot: AtlasSnapshot): ZoneCount =
    snapshot.zones.find(_.zoneId == zone).getOrElse(fail("Missing zone"))

  /** Hold the plan after it has reserved its seat, without polling or timing guesses. */
  private def pending[A](
    f: WorldFixture, command: Command[A], decision: Decision
  )(inspect: IO[Unit]): IO[Unit] =
    for
      ready <- Deferred[IO, Unit]
      release <- Deferred[IO, Unit]
      paused = new APIMessage[Either[CommandError, A]]:
        override def plan(connection: Connection): IO[Either[CommandError, A]] =
          command.plan(connection).flatMap {
            case Left(e) => IO.raiseError(new AssertionError(s"Plan failed before reservation: $e"))
            case success @ Right(_) =>
              ready.complete(()) *> release.get.as(
                if decision == Decision.Rollback then Left(maintenance) else success)
          }
      _ <- Resource.make(f.tx.run(paused).start)(_.cancel).use { running =>
        for
          _ <- IO.race(ready.get, running.join).flatMap {
            case Left(_) => IO.unit
            case Right(_) => running.joinWithNever.flatMap(_ => IO(fail("Expected a pending transaction")))
          }
          _ <- inspect
          _ <- decision match
            case Decision.Cancel => running.cancel *> running.join.map(outcome => assert(outcome.isCanceled))
            case Decision.Commit => release.complete(()) *> ok(running.joinWithNever).void
            case Decision.Rollback => release.complete(()) *>
              running.joinWithNever.map(result => assert(result == Left(maintenance)))
        yield ()
      }
    yield ()

  private def replace(path: Path, before: String, after: String): IO[Unit] = IO.blocking {
    val original = Files.readString(path)
    assert(original.contains(before), s"Missing fixture fragment $before")
    Files.writeString(path, original.replace(before, after))
    ()
  }

  private def load(): IO[Unit] =
    val tx = db()._2
    def check(root: Path): IO[Either[CommandError, Campus]] =
      tx.live(LoadCampusMessage(Some(root.resolve("a"))))
    val outdoorDoor = """{"entrance":{"x":50,"y":43},"destination":{"scene":"auditorium-hall","tile":{"x":5,"y":8}}}"""
    val projection = """{"entrance":{"x":50,"y":43},"destination":"auditorium-hall"}"""
    val publicDoors = "public/scenes/auditorium-outdoor/portals.json"
    val invalid = List(
      ("campus.json", outdoorDoor, s"$outdoorDoor,$outdoorDoor"),
      ("campus.json", outdoorDoor, outdoorDoor.replace("50", "-1")),
      ("campus.json", outdoorDoor, outdoorDoor.replace("auditorium-hall", "jinchunyuan-garden")),
      ("campus.json", outdoorDoor, outdoorDoor.replace("auditorium-hall", "missing-room")),
      ("campus.json", outdoorDoor, outdoorDoor.replace("5,\"y\":8", "1,\"y\":1")),
      ("campus.json", outdoorDoor, outdoorDoor.replace("5,\"y\":8", "5,\"y\":9")),
      ("campus.json", """"capacity":100""", """"capacity":"100""""),
      ("campus.json", """"capacity":100""", """"capacity":0"""),
      ("campus.json", """"capacity":100""", """"capacity":1,"capacity":100"""),
      ("campus.json", """"name":"大礼堂区"""", """"name":"  """"),
      ("campus.json", "scenes/auditorium-hall/map.tmj", "scenes/../map.tmj"),
      (publicDoors, projection, ""),
      (publicDoors, projection, s"$projection,$projection"),
      (publicDoors, projection, projection.replace("entrance", "tile")),
      (publicDoors, projection, projection.dropRight(1) + ""","target":{"x":5,"y":8}}"""),
      ("public/scenes/auditorium-hall/map.tmj", "AHC test map", "different attribution"),
      ("public/scenes/auditorium-hall/inspect.json", "[]", """[{"tile":{"x":5,"y":9},"text":"door"}]""")
    )
    (CampusFixtures.packaged, CampusFixtures.withDoors).tupled.use { case (bundle, root) =>
      for
        real <- ok(check(bundle))
        builtin <- ok(tx.live(LoadCampusMessage(None)))
        _ <- IO(assertEquals(real, builtin))
        _ <- IO(assertEquals(real.scenes(outdoor).referenceTile, Tile(61, 35)))
        initial <- ok(check(root))
        _ <- IO(assertEquals(initial.scenes(outdoor).grid.portals(entrance).destination, Location(hall, anchor)))
        _ <- IO(assertEquals(initial.scenes(hall).grid.portals(back).destination, Location(outdoor, south)))
        _ <- invalid.traverse_ { case (name, from, to) =>
          val file = root.resolve("staging").resolve(name)
          for
            previous <- IO.blocking(Files.readString(file))
            _ <- replace(file, from, to)
            _ <- CampusFixtures.seal(root)
            result <- check(root)
            _ <- IO(assert(result.isLeft, s"Accepted invalid $name replacement $to"))
            _ <- IO.blocking(Files.writeString(file, previous))
          yield ()
        }
        _ <- CampusFixtures.seal(root)
        restored <- ok(check(root))
        _ <- IO(assertEquals(restored, initial))
        unaffected <- ok(check(bundle))
      yield assertEquals(unaffected, real)
    }

  private def capacity(root: Path, seats: Int): IO[Unit] =
    replace(root.resolve("staging/campus.json"), """"capacity":100""", s""""capacity":$seats""") *>
      CampusFixtures.seal(root)

  private def enter(): IO[Unit] =
    val environment = CampusFixtures.withDoors.evalTap(root => capacity(root, 1))
      .flatMap(root => WorldFixture.start(root, db()))
    environment.use { f =>
      (f.pilot("entryone"), f.pilot("entrytwo")).tupled.use { case (one, two) =>
        for
          a <- atlas(f, one)
          b <- atlas(f, two)
          _ <- IO(assertEquals(count(b), ZoneCount(zone, "大礼堂区", 0, 1, true)))
          action = entry(f, one, a.revision)
          _ <- List(Decision.Rollback, Decision.Cancel, Decision.Commit).traverse_ { decision =>
            pending(f, action, decision) {
              for
                snapshot <- atlas(f, two)
                _ <- IO(assertEquals(count(snapshot).online, 0))
                _ <- IO(assertEquals(snapshot.mp.toDouble, 100.0))
                refused <- f.tx.run(entry(f, two, b.revision))
              yield assert(refused == Left(full))
            }
          }
          state <- f.world.current.get
          _ <- IO {
            assertEquals(state._1.online.keySet, Set(one._1.account.id))
            assertEquals(state._1.online(one._1.account.id).state.mp.toDouble, 80.0)
            assertEquals(state._1.online(one._1.account.id).state.scene, outdoor)
            assert(state._2.isEmpty)
          }
          now <- atlas(f, two)
          _ <- IO(assertEquals(count(now), ZoneCount(zone, "大礼堂区", 1, 1, true)))
          _ <- IO(assertEquals(now.mp.toDouble, 100.0))
          _ <- place(f, one, OccupantPosition.Standing(south))
          crossed <- ok(f.tx.run(portal(f, one, state._1.revisions(one._1.account.id))))
          _ <- IO(assertEquals(crossed.avatar.location.scene, hall))
          indoor <- atlas(f, two)
        yield assertEquals(count(indoor).online, 1)
      }
    }

  private def selectDoor(): IO[Unit] =
    CampusFixtures.withDoors.flatMap(root => WorldFixture.start(root, db())).use { f =>
      f.pilot("selectdoor").use { p =>
        val id = p._1.account.id
        for
          info <- ok(f.tx.live(GetWorldInfoMessage()(using f.world)))
          _ <- IO {
            assertEquals(info.maps.size, 3)
            val json = info.asJson.noSpaces
            assert(!json.contains("reference") && !json.contains("portals") && !json.contains("anchor"))
          }
          initial <- atlas(f, p)
          absent <- f.tx.run(portal(f, p, initial.revision))
          _ <- IO(assert(absent == Left(CommandError.Conflict(ConflictReason.NotInWorld))))
          inGarden <- buy(f, p, garden)
          wrong <- f.tx.run(portal(f, p, inGarden))
          _ <- IO(assert(wrong.isLeft))
          _ <- leave(f, p, inGarden)
          revision <- buy(f, p)
          _ <- List(Tile(49, 44), Tile(50, 45), Tile(51, 44)).traverse_ { tile =>
            place(f, p, OccupantPosition.Standing(tile)) *>
              f.tx.run(portal(f, p, revision)).map(r => assert(r.isLeft))
          }
          future <- WorldEdit.clock.map(_.plusSeconds(120L))
          _ <- place(f, p, OccupantPosition.Passing(Tile(50, 45), south),
            MovementState(next = MovementPlan.AwaitInput(future)))
          passing <- f.tx.run(portal(f, p, revision))
          _ <- IO(assert(passing.isLeft))
          _ <- place(f, p, OccupantPosition.Standing(south))
          invalid <- f.tx.run(portal(f, p, revision, Tile(49, 43)))
          _ <- IO(assert(invalid.isLeft))
          _ <- place(f, p, OccupantPosition.Standing(Tile(50, 45)), MovementState(
            stride = Some(Stride(Tile(50, 45), south, future.plusSeconds(-121L), LandingClaim.Reserved, None))))
          result <- ok(f.tx.run(portal(f, p, revision)))
          _ <- IO(assertEquals(result.avatar.location.scene, hall))
          replay <- f.tx.run(portal(f, p, revision))
          _ <- IO(assert(replay == Left(CommandError.Conflict(ConflictReason.StaleWorld))))
          world <- f.world.current.get
          _ <- IO {
            assertNotEquals(world._1.revisions(id), revision)
            assertEquals(world._1.online(id).state.movement, stopped)
            assertEquals(world._1.online(id).state.mp.toDouble, 59.5)
          }
          _ <- place(f, p, OccupantPosition.Standing(anchor))
          returned <- ok(f.tx.run(portal(f, p, world._1.revisions(id), back)))
        yield
          assertEquals(returned.avatar.location.scene, outdoor)
          assertEquals(returned.mp, result.mp)
      }
    }

  private def land(): IO[Unit] =
    CampusFixtures.withDoors.use { root =>
      ok(db()._2.live(LoadCampusMessage(Some(root.resolve("a"))))).map { campus =>
        val target = campus.scenes(hall)
        val locations = TerrainGrid.arrivals(target, anchor)
        assertEquals(locations, locations.sortBy(p => (p.tile.y, p.tile.x)))
        assert(locations.contains(Location(hall, anchor)))
        assert(!locations.contains(Location(hall, back)))
        assert(!locations.contains(Location(hall, Tile(6, 8))))
        assert(!locations.contains(Location(hall, Tile(7, 8))))
        assert(target.reachable(Tile(7, 8)))
        val reachable = Set(Tile(5, 8), Tile(5, 7), Tile(4, 8), Tile(3, 8), Tile(4, 7),
          Tile(4, 9), Tile(5, 6), Tile(6, 7))
        assertEquals(locations.toSet, reachable.map(p => Location(hall, p)))
        assertEquals(TerrainGrid.arrivals(target, back), Vector.empty[Location])
        assert(!campus.scenes(outdoor).reachable(entrance))
      }
    }

  private def chooseEntrance(): IO[Unit] =
    CampusFixtures.withDoors.evalTap(CampusFixtures.twoEntrances).use { root =>
      def trial(radius: Int, name: String): IO[Unit] =
        val rules = GameRules.default.copy(mpRegenPerSec = 0.0, visionRadius = radius)
        WorldFixture.start(root, db(), rules).use { f =>
          f.pilot(name).use { p =>
            for
              version <- buy(f, p)
              state <- f.world.current.get
              _ <- IO(assertEquals(state._1.online(p._1.account.id).state.location, Location(outdoor, south)))
              selected <- f.tx.run(portal(f, p, version, Tile(51, 44)))
              snapshot <- f.art.read
              allowed = TerrainGrid.arrivals(snapshot.campus.scenes(hall), Tile(9, 2))
            yield
              if radius == 0 then assert(selected.isLeft)
              else assert(selected.exists(s => allowed.contains(s.avatar.location)))
          }
        }
      trial(0, "hiddendoor") *> trial(10, "choosedoor")
    }

  private def exchange(): IO[Unit] =
    CampusFixtures.withDoors.evalTap(CampusFixtures.singleLanding)
      .flatMap(root => WorldFixture.start(root, db())).use { f =>
        (f.pilot("exchangeone"), f.pilot("exchangetwo")).tupled.use { case (one, two) =>
          val first = one._1.account.id
          val second = two._1.account.id
          for
            a <- buy(f, one)
            b <- buy(f, two)
            until <- WorldEdit.clock.map(_.plusSeconds(120))
            _ <- place(f, one, OccupantPosition.Standing(south),
              MovementState(resolvedThrough = Some(parsed(WalkSeq.parse(3L)))))
            _ <- place(f, two, OccupantPosition.Passing(south, Tile(49, 44)),
              MovementState(next = MovementPlan.AwaitInput(until)))
            before <- f.world.current.get
            _ <- List(Decision.Rollback, Decision.Cancel, Decision.Commit).traverse_ { decision =>
              pending(f, portal(f, one, a), decision) {
                for
                  tentative <- f.world.current.get
                  _ <- IO {
                    assertEquals(tentative._1.online, before._1.online)
                    assertEquals(tentative._1.revisions, before._1.revisions)
                    assert(tentative._2(first).contains(Location(hall, anchor)))
                  }
                  refused <- f.tx.run(portal(f, two, b))
                  _ <- IO(assert(refused == Left(noSpace)))
                  after <- f.world.current.get
                yield assertEquals(after._1.online(second), before._1.online(second))
              }
            }
            complete <- f.world.current.get
            _ <- IO {
              assertEquals(complete._1.online.size, 2)
              assertEquals(complete._1.online(first).state.location, Location(hall, anchor))
              assertEquals(complete._1.online(first).state.movement, stopped)
              assertEquals(complete._1.online(first).state.mp, before._1.online(first).state.mp)
              assertNotEquals(complete._1.revisions(first), a)
              assertEquals(complete._1.revisions(second), b)
              assert(complete._2.isEmpty)
            }
            _ <- place(f, two, OccupantPosition.Standing(south))
            blocked <- f.tx.run(portal(f, two, b))
            _ <- IO(assert(blocked == Left(noSpace)))
            _ <- ok(f.tx.run(portal(f, one, complete._1.revisions(first), back)))
            accepted <- ok(f.tx.run(portal(f, two, b)))
          yield assertEquals(accepted.avatar.location, Location(hall, anchor))
        }
      }

  private def stored(f: WorldFixture, session: SessionIssued): IO[AvatarRecord] =
    val read = new APIMessage[Either[CommandError, AvatarRecord]]:
      override def plan(connection: Connection): IO[Either[CommandError, AvatarRecord]] =
        AvatarTable.find(connection, session.actor.account.id)
          .map(_.toRight(CommandError.NotFound("avatar")))
    ok(f.tx.run(read))

  private def exit(): IO[Unit] =
    CampusFixtures.withDoors.use { root =>
      def runtime = WorldFixture.start(root, db())
      val firstRun = runtime.use { f =>
        for
          session <- f.register("doorleave")
          recordAndVersion <- (f.open(session), f.pilot("gardenfriend")).tupled.use { case (lease, other) =>
            val p = session.actor -> lease
            val id = session.actor.account.id
            for
              gardenVersion <- buy(f, other, garden)
              outdoorVersion <- buy(f, p)
              free <- leave(f, p, outdoorVersion)
              _ <- IO(assert(free.presence.scene.isEmpty))
              once <- atlas(f, p)
              _ <- IO(assertEquals(once.mp.toDouble, 80.0))
              second <- buy(f, p)
              _ <- place(f, p, OccupantPosition.Standing(south))
              _ <- ok(f.tx.run(portal(f, p, second)))
              indoor <- f.world.current.get
              _ <- leave(f, p, indoor._1.revisions(id))
              twice <- atlas(f, p)
              _ <- IO(assertEquals(twice.mp.toDouble, 60.0))
              _ <- buy(f, p)
              previous <- f.art.read
              _ <- close(f)
              closed <- f.art.read
              _ <- close(f)
              waiting <- atlas(f, p)
              _ <- IO {
                assertEquals(closed.release, previous.release)
                assertEquals(count(waiting), ZoneCount(zone, "大礼堂区", 0, 100, false))
                assertEquals(waiting.mp.toDouble, 40.0)
                assert(waiting.zones.exists(z => z.zoneId == garden && z.online == 1 && z.isOpen))
              }
              refused <- f.tx.run(entry(f, p, waiting.revision))
              _ <- IO(assert(refused == Left(maintenance)))
              _ <- open(f)
              _ <- open(f)
              current <- f.art.read
              _ <- IO {
                assertEquals(current.release, previous.release)
                assertEquals(current.status(zone), ZoneStatus.Open)
                assert(current.reopening.isEmpty)
              }
              _ <- leave(f, other, gardenVersion)
              renewed <- buy(f, p)
              _ <- ok(f.tx.run(SnapshotWorldMessage(id)(using f.world)))
              record <- stored(f, session)
              _ <- IO(assertEquals(record.mp.toDouble, 20.0))
            yield record -> renewed
          }
        yield (session, recordAndVersion)
      }
      firstRun.flatMap { case (session, (record, oldVersion)) =>
        runtime.use { f =>
          for
            state <- f.world.current.get
            _ <- IO {
              assert(state._1.online.isEmpty)
              assert(state._2.isEmpty)
            }
            after <- stored(f, session)
            _ <- IO(assertEquals(after, record))
            _ <- f.open(session).use { lease =>
              val p = session.actor -> lease
              for
                fresh <- atlas(f, p)
                _ <- IO {
                  assertEquals(fresh.mp, record.mp)
                  assertNotEquals(fresh.revision, oldVersion)
                  assertEquals(count(fresh).online, 0)
                }
                replay <- f.tx.run(entry(f, p, oldVersion))
              yield assert(replay == Left(CommandError.Conflict(ConflictReason.StaleWorld)))
            }
          yield ()
        }
      }
    }
