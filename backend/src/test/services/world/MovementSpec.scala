package services.world

import java.time.Instant
import services.identity.objects.AccountId
import services.system.objects.{CommandError, JsonConventions, Timestamp}
import services.world.objects.*
import services.world.utils.*

final class MovementSpec extends munit.FunSuite:
  private val rules = GameRules.default.copy(mpRegenPerSec = 0.0)
  private val scene = SceneId.parse("auditorium-outdoor").fold(s => fail(s), identity)
  private val hall = SceneId.parse("auditorium-hall").fold(s => fail(s), identity)
  private val base = WalkGrid(12, 3, Vector.fill(36)(Terrain.Walkable), Map.empty)
  private def at(ms: Long): Timestamp = Timestamp.fromInstant(Instant.ofEpochMilli(ms))
  private def seq(i: Int): WalkSeq = WalkSeq.parse(i.toLong).fold(s => fail(s), identity)
  private def account(n: Int): AccountId =
    JsonConventions.decodeStrict[AccountId](s"\"00000000-0000-4000-8000-00000000000$n\"")
      .fold(e => fail(e.getMessage), identity)
  private val a = Tile(0, 0)
  private val b = Tile(1, 0)
  private val c = Tile(2, 0)
  private val d = Tile(3, 0)
  private val crowd = Set(b, c)
  private val player = AvatarState(scene, OccupantPosition.Standing(a), Facing.S, Mp.literal(100.0), at(0))
  private def manual(
    count: Int, occupied: Set[Tile] = Set.empty, initial: AvatarState = player
  ): AvatarState =
    (1 to count).foldLeft(initial) { (state, number) =>
      Movement.walk(state, WalkInput(seq(number), Facing.E), at(0), occupied, base, rules)
    }
  private def settle(state: AvatarState, ms: Long, taken: Set[Tile] = Set.empty): MovementAdvance =
    Movement.advance(state, at(ms), taken, base, rules)

  private def route(
    state: AvatarState, dest: Tile, taken: Set[Tile], now: Timestamp = at(0)
  ): AvatarState =
    val seen = Vision.visible(base, state.position.currentTile, rules.visionRadius)
    val path = Movement.route(state, dest, seen, taken, base, rules)
      .fold(e => fail(e.toString), identity)
    Movement.follow(state, dest, path, now, rules, taken, base)

  test("逐次采样和延迟一秒的四步补算均遵守原定落地时刻") {
    val motion = manual(4)
    assertEquals(Movement.nextDue(motion), Some(at(250)))
    assertEquals(settle(motion, 249), MovementAdvance(motion, None, Vector.empty))
    val one = Movement.advanceOne(motion, at(1000), Set.empty, base, rules)
    assertEquals(one.state.position, OccupantPosition.Standing(b))
    assertEquals(one.landedAt, Some(at(250)))
    assertEquals(one.state.movement.resolvedThrough, Some(seq(1)))
    assertEquals(Movement.nextDue(one.state), Some(at(500)))
    val late = settle(motion, 1000)
    val each = (100 to 1000 by 100).foldLeft(motion)((s, ms) => settle(s, ms).state)
    assertEquals(each, late.state)
    assertEquals(late.landed, Vector(b, c, d, Tile(4, 0)))
    assertEquals(late.landedAt, Some(at(1000)))
    assertEquals(late.state.mp.toDouble, 98.0)
    assertEquals(late.state.movement, MovementState(resolvedThrough = Some(seq(4))))
    assertEquals(settle(manual(4, initial = player.copy(mp = Mp.zero)), 1000).state.mp, Mp.zero)
    val newKey = Movement.walk(late.state, WalkInput(seq(5), Facing.E), at(1600), Set.empty, base, rules)
    assertEquals(Movement.nextDue(newKey), Some(at(1850)))
  }

  test("先在约定落地时刻扣费，结算到观察时刻不会吃掉恢复量") {
    val normal = GameRules.default
    val result = Movement.advance(manual(1), at(300), Set.empty, base, normal)
    assertEquals(result.state.mp.toDouble, 99.5)
    assertEquals(result.state.mpAt, at(250))
    val now = Vitals.settle(OnlineAvatar(result.state, None), at(300), normal)
    assertEqualsDouble(now.state.mp.toDouble, 99.7, 1e-9)
    assertEquals(Movement.stepMillis(rules.copy(walkSpeedTilesPerSec = 3.0)), 333L)
  }

  test("连续穿行不提前取得出口停靠权，手动和自动共享落地规则") {
    val agent = BodyPlanner.advance(BodyState.GoTo(d), player, base, Vision.visible(base, a, 10),
      BodyScene(Map.empty, Map.empty, crowd), at(0), rules, 41)
    val delegated = agent match
      case BodyStep.Continue(_, state) => state
      case _ => fail("计划未启动")
    List(manual(3, crowd), route(player, d, crowd), delegated).foreach { motion =>
      assertEquals(Occupancy.reserved(OnlineAvatar(motion, None)), Set(Location(scene, a)))
      val first = settle(motion, 250, crowd).state
      assertEquals(first.position, OccupantPosition.Passing(b, a))
      assertEquals(Occupancy.reserved(OnlineAvatar(first, None)), Set(Location(scene, a)))
      val second = settle(first, 500, crowd).state
      assertEquals(second.position, OccupantPosition.Passing(c, a))
      assertEquals(Occupancy.reserved(OnlineAvatar(second, None)), Set(Location(scene, a), Location(scene, d)))
      val third = settle(second, 750, crowd).state
      assertEquals(third.position, OccupantPosition.Standing(d))
      assertEquals(Occupancy.reserved(OnlineAvatar(third, None)), Set(Location(scene, d)))
      assertEquals(third.mp.toDouble, 98.5)
      assertEquals(Movement.stop(second, crowd, base).position, OccupantPosition.Standing(a))
      assertEquals(Movement.stop(second, Set(b), base).position, OccupantPosition.Standing(c))
      assertEquals(Movement.stop(second, Set(b), base).mp.toDouble, 99.0)
    }
  }

  test("自动末步拿不到新空位立即取消，经过的格子仍按序计费") {
    val previous = settle(route(player, d, crowd), 250, crowd).state
    val blocked = settle(previous, 500, crowd + d)
    assertEquals(blocked.state.position, OccupantPosition.Standing(a))
    assertEquals(blocked.state.mp.toDouble, 99.0)
    assertEquals(blocked.state.movement, MovementState())
    assertEquals(blocked.landed, Vector(c))
    assertEquals(blocked.landedAt, Some(at(500)))
    val available = settle(previous, 500, Set(b, d))
    assertEquals(available.state.position, OccupantPosition.Standing(c))
  }

  test("穿行等待恰在 250 毫秒截止，退回或停稳都保留原落地时间") {
    val motion = manual(1, Set(b))
    val waiting = settle(motion, 499, Set(b)).state
    assertEquals(waiting.position, OccupantPosition.Passing(b, a))
    assertEquals(waiting.movement.plan, MovementPlan.AwaitInput(at(500)))
    val command = WalkInput(seq(2), Facing.E)
    val early = Movement.walk(waiting, command, at(499), Set(b), base, rules)
    assertEquals(early.movement.stride.map(_.to), Some(c))
    assertEquals(Movement.nextDue(early), Some(at(749)))
    val due = settle(motion, 500, Set(b))
    assertEquals(due.state.position, OccupantPosition.Standing(a))
    assertEquals(due.landedAt, Some(at(250)))
    assertEquals(due.landed, Vector(b))
    assertEquals(due.state.mp.toDouble, 99.5)
    val late = Movement.walk(due.state, command, at(500), Set(b), base, rules)
    assertEquals(late.movement.stride.map(_.to), Some(b))
    assertEquals(Movement.nextDue(late), Some(at(750)))
    assertEquals(settle(waiting, 500).state.position, OccupantPosition.Standing(b))
    assertEquals(Movement.stop(motion, Set(b), base).mp, player.mp)
  }

  test("手动失败只确认当前键，余下的从安全位置开始") {
    val blocked = Movement.walk(player, WalkInput(seq(1), Facing.N), at(0), Set.empty, base, rules)
    assertEquals(blocked.facing, Facing.N)
    assertEquals(blocked.movement, MovementState(resolvedThrough = Some(seq(1))))
    val keys = List(WalkInput(seq(7), Facing.E), WalkInput(seq(8), Facing.N), WalkInput(seq(9), Facing.S))
    val motion = keys.foldLeft(player)((s, k) => Movement.walk(s, k, at(0), Set(b), base, rules))
    val next = settle(motion, 250, Set(b)).state
    assertEquals(next.position, OccupantPosition.Standing(a))
    assertEquals(next.movement.resolvedThrough, Some(seq(8)))
    assertEquals(next.movement.stride.map(_.to), Some(Tile(0, 1)))
    assertEquals(next.movement.stride.flatMap(_.seq), Some(seq(9)))
    val stopped = Movement.stop(next, Set(b), base)
    assertEquals(stopped.mp.toDouble, 99.5)
    assertEquals(stopped.movement, MovementState(resolvedThrough = Some(seq(9))))
  }

  test("四个排队键只在落地后确认，溢出整段撤销，往返原位保留两次落地") {
    val queued = manual(5)
    assertEquals(queued.movement.resolvedThrough, None)
    assertEquals(settle(queued, 250).state.movement.resolvedThrough, Some(seq(1)))
    assertEquals(Movement.stop(queued, Set.empty, base).movement.resolvedThrough, Some(seq(5)))
    val overflow = manual(6)
    assertEquals(overflow.position, player.position)
    assertEquals(overflow.mp, player.mp)
    assertEquals(overflow.movement, MovementState(resolvedThrough = Some(seq(6))))
    val back = Movement.walk(manual(1), WalkInput(seq(9), Facing.W), at(10), Set.empty, base, rules)
    val actual = settle(back, 1000)
    assertEquals(actual.landed, Vector(b, a))
    assertEquals(actual.state.position, player.position)
    assertEquals(actual.state.mp.toDouble, 99.0)
    assertEquals(actual.state.movement.resolvedThrough, Some(seq(9)))
  }

  test("改目标清除旧版序号并保留半步，将原本穿行的终点改为独占") {
    val input = manual(3, Set(b))
    val seen = Vision.visible(base, a, 10)
    assertEquals(Movement.route(input, b, seen, Set(b), base, rules),
      Left(CommandError.Invalid("target", "occupied")))
    assert(Movement.route(input, Tile(11, 0), seen, Set.empty, base, rules).isLeft)
    val finalStep = route(input, b, Set.empty, at(150))
    assertEquals(finalStep.movement.stride, Some(Stride(a, b, at(250), LandingClaim.Reserved, None)))
    assertEquals(finalStep.movement.plan, MovementPlan.RouteTo(Stride(a, b, at(250), LandingClaim.Reserved, None), b, Nil))
    assertEquals(settle(finalStep, 250).state.movement, MovementState())
    val redirected = route(input, d, Set(b), at(150))
    assertEquals(redirected.movement.plan, MovementPlan.RouteTo(Stride(a, b, at(250), LandingClaim.Transit, None), d, List(c, d)))
    assertEquals(settle(redirected, 750, Set(b)).state.position, OccupantPosition.Standing(d))
    assertEquals(route(player, a, Set.empty).movement, MovementState())
  }

  test("临时接管到期的边界优先于落地，不追扣到期后未完成的半步") {
    List(19999L, 20000L, 20001L).foreach { due =>
      val s = Movement.walk(player, WalkInput(seq(1), Facing.E), at(due - 250), Set.empty, base, rules)
      val result = Movement.advance(s, at(20100), Set.empty, base, rules, Some(at(20000)))
      val onTime = due < 20000L
      assertEquals(result.state.position, OccupantPosition.Standing(if onTime then b else a))
      assertEquals(result.state.mp.toDouble, if onTime then 99.5 else 100.0)
      assertEquals(result.landedAt, Option.when(onTime)(at(due)))
      assertEquals(Movement.nextDue(result.state), None)
    }
  }

  test("同格竞争按账号和场景合并预留，传送优先距请求格最近的上方空格") {
    val first = manual(1)
    val others = player.copy(position = OccupantPosition.Standing(c))
    val third = others.copy(scene = hall, position = OccupantPosition.Standing(d))
    val state = WorldState(
      Map(account(1) -> OnlineAvatar(first, None), account(2) -> OnlineAvatar(others, None),
        account(3) -> OnlineAvatar(third, None)), Map.empty, Map.empty, Map.empty, Map.empty)
    val taken = Occupancy.taken(state, account(2), scene, Set(Location(scene, c), Location(hall, d)))
    assertEquals(taken, Set(a, b, c))
    val contender = Movement.walk(others, WalkInput(seq(1), Facing.W), at(0), taken, base, rules)
    assertEquals(contender.movement.stride.map(_.claim), Some(LandingClaim.Transit))
    assertEquals(Occupancy.reserved(OnlineAvatar(contender, None)), Set(Location(scene, c)))
    assertEquals(Occupancy.taken(state, account(1), hall, Set.empty), Set(d))
    val center = Tile(5, 1)
    assertEquals(Occupancy.nearestFree(base, center, Set(center)), Some(Tile(5, 0)))
    assertEquals(Occupancy.nearestFree(base, center, Set.empty), Some(center))
    assertEquals(Occupancy.nearestFree(base, center, TerrainGrid.flood(base, a, None)), None)
    assertEquals(Vitals.teleportCost(a, Tile(30, 40), rules).toDouble, 25.0)
  }

  test("八人交错改线、撤销和穿行，逐次验证独占停点不相交") {
    val random = new scala.util.Random(3362)
    val grid = WalkGrid(10, 1, Vector.fill(10)(Terrain.Walkable), Map.empty)
    val seen = TerrainGrid.flood(grid, a, None)
    val ids = (1 to 8).map(account).toVector
    val online = ids.zipWithIndex.map { (id, i) =>
      id -> OnlineAvatar(player.copy(position = OccupantPosition.Standing(Tile(i, 0))), None)
    }.toMap
    var world = WorldState(online, Map.empty, Map.empty, Map.empty, Map.empty)
    var passing = 0
    for
      tick <- 1 to 256
      id <- random.shuffle(ids)
    do
      val now = at(tick * 100L)
      val occupied = Occupancy.taken(world, id, scene, Set.empty)
      val state = Movement.advance(world.online(id).state, now, occupied, grid, rules).state
      val action = random.nextInt(8)
      val changed = action match
        case 0 => Movement.stop(state, occupied, grid)
        case 1 =>
          val target = Tile(random.nextInt(grid.width), 0)
          Movement.route(state, target, seen, occupied, grid, rules)
            .fold(_ => state, path => Movement.follow(state, target, path, now, rules, occupied, grid))
        case 2 | 3 => state
        case _ =>
          val direction = if action % 2 == 0 then Facing.E else Facing.W
          Movement.walk(state, WalkInput(seq(tick), direction), now, occupied, grid, rules)
      changed.position match
        case OccupantPosition.Passing(_, _) => passing += 1
        case OccupantPosition.Standing(_) => ()
      world = world.copy(online = world.online.updated(id, OnlineAvatar(changed, None)))
      val claims = world.online.valuesIterator.flatMap(Occupancy.reserved).toVector
      assertEquals(claims.size, claims.distinct.size, clues(tick, id))
      assert(claims.forall(location => seen(location.tile)))
    assert(passing > 0)
  }
