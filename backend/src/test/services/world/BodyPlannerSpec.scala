package services.world

import java.time.Instant
import services.identity.objects.{AccountId, Handle}
import services.social.objects.CircleId
import services.system.objects.{JsonConventions, Timestamp}
import services.world.objects.*
import services.world.utils.*

final class BodyPlannerSpec extends munit.FunSuite:
  private val sceneId = SceneId.parse("outdoor").fold(s => fail(s), identity)
  private val peerName = Handle.parse("friend").fold(s => fail(s), identity)
  private def account(n: Int): AccountId =
    JsonConventions.decodeStrict[AccountId](s"\"00000000-0000-4000-8000-00000000000$n\"")
      .fold(e => fail(e.getMessage), identity)
  private val circle =
    JsonConventions.decodeStrict[CircleId]("\"00000000-0000-4000-8000-000000000011\"")
      .fold(e => fail(e.getMessage), identity)
  private def at(ms: Long): Timestamp = Timestamp.fromInstant(Instant.ofEpochMilli(ms))
  private def x(n: Int): Tile = Tile(n, 0)
  private val line = WalkGrid(14, 1, Vector.fill(14)(Terrain.Walkable), Map.empty)
  private val empty = BodyScene(Map.empty, Map.empty, Set.empty)
  private val player = AvatarState(sceneId, OccupantPosition.Standing(x(0)), Facing.E, Mp.literal(100.0), at(0))
  private val rules = GameRules.default

  private def step(
    body: BodyState, avatar: AvatarState = player, ms: Long = 0,
    scene: BodyScene = empty, grid: WalkGrid = line, config: GameRules = rules
  ): BodyStep =
    val seen = Vision.visible(grid, avatar.location.tile, config.visionRadius)
    BodyPlanner.advance(body, avatar, grid, seen, scene, at(ms), config, 14)

  private def continuing(result: BodyStep): (BodyState, AvatarState) = result match
    case BodyStep.Continue(body, actor) => (body, actor)
    case other => fail(s"unexpected finish $other")

  private def route(avatar: AvatarState): List[Tile] =
    avatar.movement.plan match
      case MovementPlan.RouteTo(stride, _, path) => stride.to :: path
      case _ => fail(s"expected active route, got ${avatar.movement}")

  test("Idle 不覆盖显式路线，频繁规划不会重置到达时间") {
    val state = Movement.follow(player, x(3), List(x(1), x(2), x(3)), at(0), rules, Set.empty, line)
    for ms <- List(100L, 200L) do
      assertEquals(step(BodyState.Idle, state, ms), BodyStep.Continue(BodyState.Idle, state))
      val body = BodyState.GoTo(x(3))
      assertEquals(step(body, state, ms), BodyStep.Continue(body, state))
    val settled = Movement.advance(state, at(250), Set.empty, line, rules)
    assertEquals(settled.state.location.tile, x(1))
    assertEquals(Movement.nextDue(settled.state), Some(at(500)))
  }

  test("GoTo 绕墙分段，每段在规划当时全程可见，只有站稳才抵达") {
    val map = WalkGrid(12, 6, Vector.tabulate(72)(i =>
      if i % 12 == 4 && i / 12 < 5 then Terrain.OpaqueBarrier else Terrain.Walkable), Map.empty)
    val config = rules.copy(visionRadius = 3, moveMaxSteps = 3)
    val goal = Tile(10, 2)
    val body = BodyState.GoTo(goal)
    var actor = player.copy(position = OccupantPosition.Standing(Tile(0, 2)))
    var count = 0
    while actor.location.tile != goal && count < 24 do
      val now = count * 1000L
      val (_, walking) = continuing(step(body, actor, now, grid = map, config = config))
      val seen = Vision.visible(map, actor.location.tile, config.visionRadius)
      val path = route(walking)
      assert(path.size <= config.moveMaxSteps && path.forall(seen))
      assert(path.forall(t => TerrainGrid.walkable(map, t)))
      val landed = Movement.advance(walking, at(now + 1000L), Set.empty, map, config)
      assertEquals(landed.landed, path.toVector)
      actor = landed.state
      count += 1
    assert(count > 1 && actor.position == OccupantPosition.Standing(goal))
    assertEquals(step(body, actor, count * 1000L, grid = map, config = config),
      BodyStep.Finished(actor, BodyDoneReason.Arrived))
    assertEquals(step(BodyState.Idle, actor, count * 1000L + 100, grid = map),
      BodyStep.Continue(BodyState.Idle, actor))
  }

  test("静态不连通才算无路，暂时占位可以穿过或等待") {
    val body = BodyState.GoTo(x(3))
    val blocked = line.copy(cells = line.cells.updated(2, Terrain.Barrier))
    assertEquals(step(body, grid = blocked), BodyStep.Finished(player, BodyDoneReason.Unreachable))
    val full = empty.copy(occupied = Set(x(1), x(2), x(3)))
    assertEquals(step(body, scene = full), BodyStep.Continue(body, player))
    val taken = empty.copy(occupied = Set(x(1), x(2)))
    val (_, walking) = continuing(step(body, scene = taken))
    assertEquals(route(walking), List(x(1), x(2), x(3)))
    val passing = Movement.advance(walking, at(250), taken.occupied, line, rules).state
    assertEquals(passing.position, OccupantPosition.Passing(x(1), x(0)))
    val passingGoal = BodyState.GoTo(x(1))
    assertEquals(step(passingGoal, passing, 300, taken), BodyStep.Continue(passingGoal, passing))
    val seen = Set(x(0), x(1), x(3))
    val destination = BodyState.GoTo(x(4))
    def go(occupied: Set[Tile]) = BodyPlanner.advance(
      destination, player, line, seen, empty.copy(occupied = occupied), at(0), rules, 14)
    assertEquals(route(continuing(go(Set.empty))._2), List(x(1)))
    assertEquals(go(Set(x(1))), BodyStep.Continue(destination, player))
  }

  test("跟随按账号判定，一次重见即清空丢失时间，连续十秒后才结束") {
    val follow = BodyState.Follow(account(1), peerName)
    val both = empty.copy(people = Map(account(1) -> x(7), account(2) -> x(7)), occupied = Set(x(7)))
    val onlySecond = both.copy(people = both.people - account(1))
    val (_, moving) = continuing(step(follow, scene = both))
    assertEquals(route(moving).last, x(5))
    val (lost, stopped) = continuing(step(follow, moving, 100, onlySecond))
    assertEquals(stopped.movement.stride, None)
    assertEquals(lost, BodyState.Follow(account(1), peerName, Some(at(100))))
    val (seenAgain, walking) = continuing(step(lost, stopped, 9100, both))
    assertEquals(seenAgain, follow)
    val (missing, stationary) = continuing(step(seenAgain, walking, 9200, onlySecond))
    assertEquals(step(missing, stationary, 19199, onlySecond), BodyStep.Continue(missing, stationary))
    assertEquals(step(missing, stationary, 19200, onlySecond),
      BodyStep.Finished(stationary, BodyDoneReason.Lost))
    val close = both.copy(people = Map(account(1) -> x(2)), occupied = Set(x(2)))
    assertEquals(step(follow, moving, 200, close), BodyStep.Continue(follow, player))
  }

  test("驻圈按完整编号查两类地标，圈心不在视野中也可先走一段") {
    val stay = BodyState.Stay(circle)
    val center = Location(sceneId, x(10))
    val shortSight = rules.copy(visionRadius = 4)
    List(CircleLandmark.AnchorOnly(center), CircleLandmark.Seekable(center)).foreach { mark =>
      val scene = empty.copy(circles = Map(circle -> mark))
      val (_, moving) = continuing(step(stay, scene = scene, config = shortSight))
      assertEquals(route(moving).last, x(4))
      val inside = player.copy(position = OccupantPosition.Standing(x(7)))
      assertEquals(step(stay, inside, scene = scene), BodyStep.Continue(stay, inside))
      val full = scene.copy(occupied = Set(x(10)))
      assertEquals(step(stay, scene = full, config = rules.copy(circleRadius = 0.5)),
        BodyStep.Continue(stay, player))
      assertEquals(step(stay, moving, 100, empty), BodyStep.Finished(player, BodyDoneReason.Dissolved))
    }
  }

  test("游走优先远离足迹，到达休息一至三秒，受阻等待一秒") {
    val initial = BodyState.Wander(Roaming.Choosing(Vector(x(4))))
    val decision = step(initial)
    assertEquals(step(initial), decision)
    val (body, active) = continuing(decision)
    assertEquals(route(active).last, x(10))
    assertEquals(step(body, active, 100), decision)
    val result = Movement.advance(active, at(2500), Set.empty, line, rules)
    val recorded = BodyPlanner.record(body, result.landed)
    val (resting, stopped) = continuing(step(recorded, result.state, 2500))
    resting match
      case BodyState.Wander(Roaming.Waiting(history, until)) =>
        assertEquals(history, Vector(x(4)) ++ result.landed)
        assert(!until.isBefore(at(3500)) && !at(5500).isBefore(until))
      case _ => fail("未进入等待")
    assertEquals(stopped.position, OccupantPosition.Standing(x(10)))
    val blocked = Movement.stop(active, Set.empty, line)
    val (retry, _) = continuing(step(body, blocked, 100))
    assertEquals(retry, BodyState.Wander(Roaming.Waiting(Vector(x(4)), at(1100))))
    val (_, noPeople) = continuing(step(BodyState.SeekCrowd()))
    val distance = TerrainGrid.distance(x(0), route(noPeople).last)
    assert(distance >= 4.0 && distance <= 10.0)
  }

  test("足迹只合并相邻重复，绕回原位和补算的中间格均保留") {
    val initial = BodyState.SeekCrowd(Roaming.Waiting(Vector(x(0)), at(4000)))
    val back = BodyPlanner.record(initial, Vector(x(0), x(1), x(1), x(0)))
    assertEquals(back, BodyState.SeekCrowd(Roaming.Waiting(Vector(x(0), x(1), x(0)), at(4000))))
    val road = WalkGrid(30, 1, Vector.fill(30)(Terrain.Walkable), Map.empty)
    val path = (1 to 29).map(x).toList
    val walking = Movement.follow(player, x(29), path, at(0), rules, Set.empty, road)
    val result = Movement.advance(walking, at(7500), Set.empty, road, rules)
    assertEquals(result.landed, path.takeRight(20).toVector)
    assertEquals(BodyPlanner.record(back, result.landed),
      BodyState.SeekCrowd(Roaming.Waiting(result.landed, at(4000))))
  }

  test("人群中心按不同账号加权，地标只选可见的开放圈，近处重估有上限") {
    val people = Map(account(1) -> x(4), account(2) -> x(4), account(3) -> x(10))
    val crowd = empty.copy(people = people, occupied = people.values.toSet)
    val mode = BodyState.SeekCrowd()
    val (body, moving) = continuing(step(mode, scene = crowd))
    assertEquals(route(moving).last, x(6))
    assertEquals(body, BodyState.SeekCrowd(Roaming.Waiting(Vector.empty, at(3000))))
    val anchor = Location(sceneId, x(2))
    val seekable = crowd.copy(circles = Map(circle -> CircleLandmark.Seekable(anchor)))
    val closed = crowd.copy(circles = Map(circle -> CircleLandmark.AnchorOnly(anchor)))
    assertEquals(route(continuing(step(mode, scene = seekable))._2).last, x(2))
    assertEquals(route(continuing(step(mode, scene = closed))._2).last, x(6))
    val close = player.copy(position = OccupantPosition.Standing(x(2)))
    val (nearby, shifted) = continuing(step(mode, close, 1000, crowd))
    nearby match
      case BodyState.SeekCrowd(Roaming.Waiting(_, until)) =>
        assert(!until.isBefore(at(2200)) && !at(3500).isBefore(until))
      case _ => fail("没有记录重估时间")
    val short = route(shifted)
    assert(short.size <= 3)
    assert(BodyPlanner.withinCrowd(x(2), short, people))
    val distant = Map(account(1) -> x(0), account(2) -> x(9))
    assert(!BodyPlanner.withinCrowd(x(4), List(x(5)), distant))
    assert(BodyPlanner.withinCrowd(x(4), List(x(3), x(2)), distant))
  }
