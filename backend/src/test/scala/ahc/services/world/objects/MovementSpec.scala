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

  test("queued steps run in order, each starting at the previous scheduled arrival (066)") {
    val next = walk(walk(walk(initial, Facing.E), Facing.W, 100), Facing.S, 200)
    assertEquals(next.queued.map(_._1), List(Facing.W, Facing.S))
    val late = tick(next, 300)
    assertEquals(late.tile, east)
    assertEquals(late.stride.map(_.arriveAt), Some(at(500)))
    val back = tick(late, 500)
    assertEquals(back.tile, origin)
    assertEquals(back.stride.map(_.arriveAt), Some(at(750)))
    assertEquals(tick(back, 750).tile, Tile(2, 2))
  }

  test("more than four queued steps is flooding: stop at the stride origin and rewind everything received") {
    val flooded = (1 to 6).foldLeft(initial) { (s, n) =>
      walk(s.copy(walkSeq = Some(n.toLong)), Facing.E, 10L * n)
    }
    assertEquals(flooded.stride, None)
    assertEquals(flooded.queued, Nil)
    assertEquals(flooded.tile, origin)
    assertEquals(flooded.correction, Some(Rewind(origin, Some(6L))))
  }

  test("a blocked queued step is rejected alone (its own seq); the steps behind it still run from the same tile") {
    def walkN(s: AvatarState, dir: Facing, n: Long, ms: Long) = walk(s.copy(walkSeq = Some(n)), dir, ms)
    val queued = walkN(walkN(walkN(initial, Facing.E, 1, 0), Facing.E, 2, 50), Facing.S, 3, 100)
    val arrived = tick(queued, 250, Set(goal))
    assertEquals(arrived.tile, east)
    assertEquals(arrived.correction, Some(Rewind(east, Some(2L))))
    assertEquals(arrived.stride.map(_.to), Some(Tile(3, 2)))
    assertEquals(arrived.queued, Nil)
  }

  test("a rewind carries the latest received Walk seq") {
    val rejected = walk(initial.copy(walkSeq = Some(41L)), Facing.N)
    assertEquals(rejected.correction, Some(Rewind(origin, Some(41L))))
  }

  test("wall, occupied keyboard destination and map edge correct without charging") {
    val edge = initial.copy(tile = Tile(0, 1), lastFree = Tile(0, 1))
    for (s, dir, taken) <- List((initial, Facing.N, Set.empty[Tile]), (initial, Facing.E, Set(east)),
                                (edge, Facing.W, Set.empty[Tile])) do
      val rejected = walk(s, dir, occupied = taken)
      assertEquals(rejected.correction.map(_.tile), Some(s.tile))
      assertEquals(rejected.stride, None)
      assertEquals(rejected.facing, dir)
      assertEquals(rejected.mp, s.mp)
  }

  test("a queued step rechecks occupancy when the first step arrives") {
    val s = walk(walk(initial, Facing.E), Facing.E, 200)
    val stopped = tick(s, 300, Set(goal))
    assertEquals(stopped.tile, east)
    assertEquals(stopped.correction.map(_.tile), Some(east))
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
