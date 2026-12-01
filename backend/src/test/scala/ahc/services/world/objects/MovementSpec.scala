package ahc.services.world.objects

import ahc.shared.SharedTypes.{Mp, Timestamp}
import java.time.Instant

class MovementSpec extends munit.FunSuite:
  private val origin = Tile(2, 1)
  private val east = Tile(3, 1)
  private val goal = Tile(4, 1)
  private val rules = GameRules.default
  private def at(ms: Long): Timestamp = Timestamp.fromInstant(Instant.ofEpochMilli(ms))
  private val grid = WalkGrid.from(8, 3, Vector.tabulate(24)(i =>
    if i == 2 then Terrain.Building else Terrain.Grass)).fold(fail(_), identity)
  private val initial = AvatarState(origin, Facing.S, Mp(3), at(0), origin)
  private def walk(s: AvatarState, dir: Facing, ms: Long = 0, occupied: Set[Tile] = Set.empty): AvatarState =
    Movement.walk(s, dir, at(ms), occupied, grid, rules)
  private def tick(s: AvatarState, ms: Long, occupied: Set[Tile] = Set.empty): AvatarState =
    Movement.advance(s, at(ms), occupied, grid, rules)
  private def route(path: Tile*): AvatarState = Movement.follow(initial, path.last, path.toList, at(0), rules)

  test("one keyboard step charges MP and changes the tile only on arrival") {
    val s = walk(initial, Facing.E)
    assertEquals(s.facing, Facing.E)
    assertEquals(tick(s, 249), s)
    assertEquals(s.tile, origin)
    val arrived = tick(s, 250)
    assertEquals(arrived.tile, east)
    assertEquals(arrived.mp, Vitals.chargeWalk(initial.mp, 1, rules))
    assertEquals(tick(walk(initial.copy(mp = Mp.zero), Facing.E), 250).tile, east)
  }

  test("only the last queued direction survives and its start is the previous scheduled arrival") {
    val next = walk(walk(walk(initial, Facing.E), Facing.W, 100), Facing.S, 200)
    val late = tick(next, 300)
    assertEquals(late.tile, east)
    assertEquals(late.stride.map(_.arriveAt), Some(at(500)))
    assertEquals(tick(late, 500).tile, Tile(3, 2))
  }

  test("wall, occupied keyboard destination and map edge correct without charging") {
    val edge = initial.copy(tile = Tile(0, 1), lastFree = Tile(0, 1))
    for (s, dir, taken) <- List((initial, Facing.N, Set.empty[Tile]), (initial, Facing.E, Set(east)),
                                (edge, Facing.W, Set.empty[Tile])) do
      val rejected = walk(s, dir, occupied = taken)
      assertEquals(rejected.correction, Some(s.tile))
      assertEquals(rejected.stride, None)
      assertEquals(rejected.facing, dir)
      assertEquals(rejected.mp, s.mp)
  }

  test("a queued step rechecks occupancy when the first step arrives") {
    val s = walk(walk(initial, Facing.E), Facing.E, 200)
    val stopped = tick(s, 300, Set(goal))
    assertEquals(stopped.tile, east)
    assertEquals(stopped.correction, Some(east))
    assertEquals(stopped.stride, None)
  }

  test("routes pass through other avatars and complete on an empty target") {
    val s = route(east, goal)
    val passing = tick(s, 300, Set(east))
    assertEquals(passing.tile, east)
    assertEquals(passing.route, Some(Route(goal, 1)))
    val done = tick(passing, 500, Set(east))
    assertEquals(done.tile, goal)
    assertEquals(done.route, None)
  }

  test("an occupied destination ends the route at the last free tile") {
    val s = route(east, goal)
    assertEquals(tick(s, 250, Set(goal)).tile, east)
    val stopped = tick(s, 250, Set(east, goal))
    assertEquals(stopped.tile, origin)
    assertEquals(stopped.route, None)
    assertEquals(stopped.stride, None)
  }

  test("manual input cancels a path while allowing its active step to finish") {
    val interrupted = walk(route(east, goal), Facing.S, 100)
    assertEquals(interrupted.route, None)
    assertEquals(tick(interrupted, 500).tile, Tile(3, 2))
  }

  test("a late tick catches up four route steps per second") {
    val s = route(east, goal, Tile(5, 1), Tile(6, 1))
    assertEquals(tick(s, 999).tile, Tile(5, 1))
    assertEquals(tick(s, 1000).tile, Tile(6, 1))
  }
