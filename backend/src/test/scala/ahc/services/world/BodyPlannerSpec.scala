package ahc.services.world

import ahc.services.identity.objects.IdentityTypes.Handle
import ahc.services.world.objects.*
import ahc.shared.SharedTypes.Timestamp
import java.time.Instant

class BodyPlannerSpec extends munit.FunSuite:
  private val rules = GameRules.default
  private val empty = BodyScene(Set.empty, None, None, Set.empty, Set.empty)
  private val grass = WalkGrid.from(50, 40, Vector.fill(2000)(Terrain.Grass)).toOption.get
  private val peer = Handle.parse("peer").toOption.get
  private val ref = ShortRef.parse("1234abcd").toOption.get
  private def at(ms: Int) = Timestamp.fromInstant(Instant.EPOCH.plusMillis(ms.toLong))
  private def start(mode: BodyMode, tile: Tile) =
    BodyStep(BodyState(mode), AvatarState(tile, Facing.E, rules.mpMax, at(0), tile))
  private def tick(before: BodyStep, ms: Int, scene: BodyScene = empty, grid: WalkGrid = grass): BodyStep =
    val now = at(ms)
    val avatar = Movement.advance(before.avatar, now, scene.occupied, grid, rules)
    BodyPlanner.advance(before.body, avatar, grid, Vision.visible(grid, avatar.tile, rules.visionRadius), scene, now, rules, 10)

  test("Wander reaches at least six distinct destinations in sixty seconds and rests between segments") {
    var sim = start(BodyMode.Wander, Tile(22, 20))
    var destinations = Set.empty[Tile]
    var arrived = Option.empty[Int]
    for t <- 0 to 60000 by 100 do
      val before = sim
      sim = tick(before, t)
      if before.avatar.target.nonEmpty && sim.avatar.target.isEmpty then
        assertEquals(Some(sim.avatar.tile), before.avatar.target)
        destinations += sim.avatar.tile
        arrived = Some(t)
      if before.avatar.target.isEmpty && sim.avatar.target.nonEmpty then
        val distance = before.avatar.tile.distanceTo(sim.avatar.target.get)
        assert(distance >= 4 && distance <= 10)
        arrived.foreach(ms => assert(t - ms >= 1000 && t - ms <= 3000))
      assert(sim.body.visited.size <= 20)
    assert(destinations.size >= 6, destinations.toString)
  }

  test("SeekCrowd approaches visible people at an empty target two to three tiles away") {
    val player = Tile(12, 10)
    val scene = empty.copy(people = Set(player), occupied = Set(player))
    val first = tick(start(BodyMode.SeekCrowd, Tile(4, 10)), 0, scene)
    val goal = first.avatar.target.get
    assert(goal.distanceTo(player) >= 2 && goal.distanceTo(player) <= 3)
    val reached = (100 to 2500 by 100).scanLeft(first)((s, t) => tick(s, t, scene))
    assert(reached.exists(_.avatar.tile == goal))
  }

  test("SeekCrowd keeps choosing short unoccupied routes around the crowd and follows its moving center") {
    var sim = start(BodyMode.SeekCrowd, Tile(21, 20))
    var goals = Set.empty[Tile]
    var refreshIntervals = Set.empty[Long]
    var chained = 0
    for t <- 0 to 20000 by 100 do
      val cx = 22 + (t / 2400).min(6)
      val people = Set(Tile(cx, 19), Tile(cx, 20), Tile(cx, 21))
      val taken = people + Tile(cx, 22)
      val before = sim
      sim = tick(before, t, empty.copy(people = people, occupied = taken))
      sim.body.crowdCenter.foreach { case (x, y) =>
        if sim.body.due != before.body.due then
          val interval = sim.body.due.get.instant.toEpochMilli - t
          assert(interval >= 1200 && interval <= 2500)
          assertEquals((x, y), (cx.toDouble, 20.0))
          refreshIntervals += interval
        if sim.avatar.target != before.avatar.target then
          val goal = sim.avatar.target.get
          assert(!taken(goal) && goal != sim.avatar.tile)
          val radius = math.hypot(goal.x - x, goal.y - y)
          assert(radius >= 1 && radius <= 4)
          val route = sim.avatar.stride.map(_.to).toList ++ sim.avatar.path
          assert(route.nonEmpty && route.size <= 3)
          assert(route.forall(p => !taken(p) && people.exists(_.distanceTo(p) <= 4)))
          if sim.body.due == before.body.due then chained += 1
          goals += goal
      }
    assert(chained >= 6 && refreshIntervals.size > 1 && goals.size >= 4)
    assert(sim.avatar.tile.distanceTo(Tile(28, 20)) <= 4)
  }

  test("SeekCrowd leaves a one-step margin for a neighbor who moves before the next decision") {
    val player = Tile(22, 20)
    val scene = empty.copy(people = Set(player), occupied = Set(player))
    val initial = start(BodyMode.SeekCrowd, Tile(24, 20))
    for ms <- 0 to 1500 by 100 do
      val sim = tick(initial, ms, scene)
      val route = sim.avatar.stride.map(_.to).toList ++ sim.avatar.path
      assert(route.nonEmpty)
      for t <- route do
        assert(t.distanceTo(player) > 1)
        for direction <- Facing.values do assert(t.distanceTo(player.next(direction)) <= 4)
  }

  test("SeekCrowd keeps the interpolated step within four tiles when the nearest neighbor changes") {
    val here = Tile(20, 20)
    val people = Set(Tile(22, 16), Tile(24, 18), Tile(24, 20))
    val step = tick(start(BodyMode.SeekCrowd, here), 0, empty.copy(people = people, occupied = people))
    assert(step.avatar.target.nonEmpty)
    val route = step.avatar.stride.map(_.to).toList ++ step.avatar.path
    for (from, to) <- (here :: route).zip(route) do
      for fraction <- 0 to 100 do
        val x = from.x + (to.x - from.x) * fraction / 100.0
        val y = from.y + (to.y - from.y) * fraction / 100.0
        assert(people.exists(p => math.hypot(x - p.x, y - p.y) <= 4))
  }

  test("SeekCrowd stays in place when no visible unoccupied short route exists") {
    val here = Tile(20, 20)
    val neighbors = Facing.values.iterator.map(here.next).toSet
    val scene = empty.copy(people = Set(here.next(Facing.E)), occupied = neighbors)
    val step = tick(start(BodyMode.SeekCrowd, here), 0, scene)
    assertEquals(step.avatar.stride, None)
    assertEquals(step.avatar.target, None)
    assert(step.body.due.exists(_.instant.toEpochMilli >= 1200))
    val open = tick(step, 100, scene.copy(occupied = scene.people))
    assert(open.avatar.stride.isDefined)
    assertEquals(open.body.due, step.body.due)
  }

  test("Follow stays near a moving player and emits lost once after ten continuous seconds without sight") {
    var sim = start(BodyMode.Follow(peer), Tile(5, 10))
    for t <- 0 to 6000 by 100 do
      val player = Tile(9 + t / 1000, 10)
      sim = tick(sim, t, empty.copy(people = Set(player), followed = Some(player), occupied = Set(player)))
      if t > 1500 then assert(sim.avatar.tile.distanceTo(player) <= 3)
    for t <- 6100 to 10000 by 100 do sim = tick(sim, t)
    sim = tick(sim, 10100, empty.copy(followed = Some(sim.avatar.tile.next(Facing.E))))
    for t <- 10200 to 20100 by 100 do
      sim = tick(sim, t)
      assertEquals(sim.done, None)
    sim = tick(sim, 20200)
    assertEquals(sim.done, Some("lost"))
    assertEquals(sim.body.mode, BodyMode.Idle)
    assertEquals(tick(sim, 20300).done, None)
  }

  test("Stay reaches a distant circle interior and reports dissolved when the circle disappears") {
    val center = Tile(29, 20)
    val scene = empty.copy(circle = Some(center))
    val inside = (0 to 12000 by 100).foldLeft(start(BodyMode.Stay(ref), Tile(5, 20)))((s, t) => tick(s, t, scene))
    assert(inside.avatar.tile.distanceTo(center) <= rules.circleRadius - 1)
    assertEquals(inside.avatar.stride, None)
    val dissolved = tick(inside, 12100)
    assertEquals(dissolved.done, Some("dissolved"))
    assertEquals(dissolved.body.mode, BodyMode.Idle)
  }

  test("GoTo walks visible segments around a building and distinguishes arrival from an unreachable goal") {
    def landscape(gap: Boolean) = WalkGrid.from(25, 15, for
      y <- 0 until 15
      x <- 0 until 25
    yield if x == 12 && (!gap || y != 3) then Terrain.Building else Terrain.Path).toOption.get
    val from = Tile(4, 10)
    val goal = Tile(22, 10)
    val grid = landscape(true)
    var sim = start(BodyMode.GoTo(goal), from)
    var stops = List.empty[String]
    for t <- 0 to 20000 by 100 do
      val before = sim
      sim = tick(before, t, grid = grid)
      if sim.avatar.target != before.avatar.target then
        sim.avatar.target.foreach(target => assert(Vision.visible(grid, sim.avatar.tile, rules.visionRadius)(target)))
      stops ++= sim.done.toList
    assertEquals(sim.avatar.tile, goal)
    assertEquals(stops, List("arrived"))
    val blocked = tick(start(BodyMode.GoTo(goal), from), 0, grid = landscape(false))
    assertEquals(blocked.done, Some("unreachable"))
  }
