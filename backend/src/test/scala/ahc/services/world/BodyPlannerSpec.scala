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

  test("SeekCrowd reaches an empty tile two to three tiles from a visible player and pauses") {
    val player = Tile(12, 10)
    val scene = empty.copy(people = Set(player), occupied = Set(player))
    val sim = (0 to 5000 by 100).foldLeft(start(BodyMode.SeekCrowd, Tile(4, 10)))((s, t) => tick(s, t, scene))
    val d = sim.avatar.tile.distanceTo(player)
    assert(d >= 2 && d <= 3, d.toString)
    assert(sim.avatar.stride.isEmpty)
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
