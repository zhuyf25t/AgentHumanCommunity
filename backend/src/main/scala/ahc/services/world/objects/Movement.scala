package ahc.services.world.objects

import ahc.shared.SharedTypes.Timestamp
import ahc.shared.CommandError

private[ahc] object Movement:
  def route(state: AvatarState, target: Tile, seen: Set[Tile], occupied: Set[Tile], grid: WalkGrid,
            rules: GameRules): Either[CommandError, List[Tile]] =
    for
      _ <- Either.cond(seen(target), (), CommandError.Invalid("target", "not visible"))
      _ <- Either.cond(grid.isWalkable(target), (), CommandError.Invalid("target", "blocked"))
      _ <- Either.cond(!occupied(target), (), CommandError.Invalid("target", "occupied"))
      from = state.stride.fold(state.tile)(_.to)
      path <- PathFinder.find(grid, from, target, seen, rules.moveMaxSteps)
        .toRight(CommandError.Invalid("target", "unreachable"))
    yield path

  def nearestFree(grid: WalkGrid, preferred: Tile, occupied: Set[Tile]): Option[Tile] =
    if grid.isWalkable(preferred) && !occupied(preferred) then Some(preferred)
    else
      (for
        y <- (0 until grid.height).iterator
        x <- (0 until grid.width).iterator
        tile = Tile(x, y) if grid.isWalkable(tile) && !occupied(tile)
      yield tile).minByOption(t => (t.distanceTo(preferred), t.y, t.x))

  private def start(s: AvatarState, to: Tile, at: Timestamp, through: Boolean, rules: GameRules): AvatarState =
    val facing = Facing.values.find(d => s.tile.next(d) == to).get
    val arrival = Timestamp.fromInstant(at.instant.plusMillis(math.round(1000.0 / rules.walkSpeedTilesPerSec)))
    s.copy(facing = facing, stride = Some(Stride(s.tile, to, arrival, through)))

  /** 一步之内最多再排四步（066），约一秒的输入：网络抖动或浏览器卡顿把几个 Walk 挤进同一步时按顺序执行、不丢；
    * 再多就是刷帧，停下并回滚。排两步不够：负载下浏览器计时器会一次补发三个（m2-load 实测）。
    */
  val maxQueued = 4

  // 停下会清空排队的步子，所以回滚点覆盖目前收到的所有 Walk：seq 取 walkSeq。
  private def rewound(stopped: AvatarState): Option[Rewind] = Some(Rewind(stopped.tile, stopped.walkSeq))

  def stop(s: AvatarState, occupied: Set[Tile], grid: WalkGrid): AvatarState =
    val tile = if occupied(s.tile) then nearestFree(grid, s.lastFree, occupied).getOrElse(s.tile) else s.tile
    s.copy(tile = tile, lastFree = tile, stride = None, queued = Nil, path = Nil, target = None)

  /** 调用方先把这个 Walk 的序号写进 `s.walkSeq`。 */
  def walk(s: AvatarState, dir: Facing, at: Timestamp, occupied: Set[Tile], grid: WalkGrid, rules: GameRules): AvatarState =
    val manual = s.copy(target = None, path = Nil)
    if manual.stride.isEmpty then stepFrom(manual.copy(queued = Nil), dir, manual.walkSeq, at, occupied, grid, rules)
    else if manual.queued.size < maxQueued then manual.copy(queued = manual.queued :+ (dir -> manual.walkSeq))
    else
      val stopped = stop(manual, occupied, grid)
      stopped.copy(correction = rewound(stopped))

  /** 从当前格走一步。走不通只拒绝这一步：回滚序号是这一步的，排在后面的步子从同一格接着试。
    * 客户端在回滚格上重放序号更大的输入，两边结果一致。
    */
  @annotation.tailrec
  private def stepFrom(s: AvatarState, dir: Facing, seq: Option[Long], at: Timestamp, occupied: Set[Tile],
                       grid: WalkGrid, rules: GameRules): AvatarState =
    val to = s.tile.next(dir)
    if grid.isWalkable(to) && !occupied(to) then start(s, to, at, false, rules)
    else
      val stopped = stop(s, occupied, grid)
      val held = stopped.copy(facing = dir, queued = s.queued, correction = Some(Rewind(stopped.tile, seq)))
      held.queued match
        case (next, nextSeq) :: rest => stepFrom(held.copy(queued = rest), next, nextSeq, at, occupied, grid, rules)
        case Nil => held

  def follow(s: AvatarState, target: Tile, path: List[Tile], at: Timestamp, rules: GameRules): AvatarState =
    val routed = s.copy(target = Some(target), queued = Nil, path = path)
    if routed.stride.isDefined then routed
    else path match
      case next :: rest => start(routed.copy(path = rest), next, at, rest.nonEmpty, rules)
      case Nil => routed.copy(target = None)

  def advance(initial: AvatarState, now: Timestamp, occupied: Set[Tile], grid: WalkGrid, rules: GameRules): AvatarState =
    var s = initial
    while s.stride.exists(step => !now.isBefore(step.arriveAt)) do
      val step = s.stride.get
      val passing = step.through && (s.path.nonEmpty || s.queued.nonEmpty)
      if occupied(step.to) && !passing then
        val stopped = stop(s, occupied, grid)
        return stopped.copy(correction = Option.when(s.target.isEmpty || stopped.tile != s.tile)(stopped.tile)
          .flatMap(_ => rewound(stopped)))
      s = s.copy(tile = step.to, stride = None, mp = Vitals.chargeWalk(s.mp, 1.0, rules),
        lastFree = if occupied(step.to) then s.lastFree else step.to)
      s.queued match
        case (dir, seq) :: rest => s = stepFrom(s.copy(queued = rest), dir, seq, step.arriveAt, occupied, grid, rules)
        case Nil => s.path match
          case next :: Nil if occupied(next) => s = stop(s, occupied, grid)
          case next :: rest => s = start(s.copy(path = rest), next, step.arriveAt, rest.nonEmpty, rules)
          case Nil => s = s.copy(target = None)
    s
