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

  def stop(s: AvatarState, occupied: Set[Tile], grid: WalkGrid): AvatarState =
    val tile = if occupied(s.tile) then nearestFree(grid, s.lastFree, occupied).getOrElse(s.tile) else s.tile
    s.copy(tile = tile, lastFree = tile, stride = None, queued = None, path = Nil, target = None)

  def walk(s: AvatarState, dir: Facing, at: Timestamp, occupied: Set[Tile], grid: WalkGrid, rules: GameRules): AvatarState =
    val manual = s.copy(target = None, path = Nil, queued = None)
    if manual.stride.isDefined then manual.copy(queued = Some(dir))
    else
      val to = manual.tile.next(dir)
      if grid.isWalkable(to) && !occupied(to) then start(manual, to, at, false, rules)
      else
        val stopped = stop(manual, occupied, grid)
        stopped.copy(facing = dir, correction = Some(stopped.tile))

  def follow(s: AvatarState, target: Tile, path: List[Tile], at: Timestamp, rules: GameRules): AvatarState =
    val routed = s.copy(target = Some(target), queued = None, path = path)
    if routed.stride.isDefined then routed
    else path match
      case next :: rest => start(routed.copy(path = rest), next, at, rest.nonEmpty, rules)
      case Nil => routed.copy(target = None)

  def advance(initial: AvatarState, now: Timestamp, occupied: Set[Tile], grid: WalkGrid, rules: GameRules): AvatarState =
    var s = initial
    while s.stride.exists(step => !now.isBefore(step.arriveAt)) do
      val step = s.stride.get
      val passing = step.through && (s.path.nonEmpty || s.queued.isDefined)
      if occupied(step.to) && !passing then
        val stopped = stop(s, occupied, grid)
        return stopped.copy(correction = Option.when(s.target.isEmpty || stopped.tile != s.tile)(stopped.tile))
      s = s.copy(tile = step.to, stride = None, mp = Vitals.chargeWalk(s.mp, 1.0, rules),
        lastFree = if occupied(step.to) then s.lastFree else step.to)
      s.queued match
        case Some(dir) => s = walk(s, dir, step.arriveAt, occupied, grid, rules)
        case None => s.path match
          case next :: Nil if occupied(next) => s = stop(s, occupied, grid)
          case next :: rest => s = start(s.copy(path = rest), next, step.arriveAt, rest.nonEmpty, rules)
          case Nil => s = s.copy(target = None)
    s
