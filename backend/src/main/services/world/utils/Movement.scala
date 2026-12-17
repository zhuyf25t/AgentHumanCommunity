package services.world.utils

import scala.annotation.tailrec
import services.system.objects.{CommandError, Timestamp}
import services.world.objects.*

private[world] object Movement:
  private[world] def stepMillis(rules: GameRules): Long =
    math.round(1000.0 / rules.walkSpeedTilesPerSec)

  private[world] def route(
    s: AvatarState, target: Tile, seen: Set[Tile], taken: Set[Tile],
    grid: WalkGrid, rules: GameRules
  ): Either[CommandError, List[Tile]] =
    val start = s.movement.stride.fold(s.position.currentTile)(_.to)
    routeFrom(start, target, seen, taken, grid, rules.moveMaxSteps)

  private[world] def routeFrom(
    start: Tile, target: Tile, seen: Set[Tile], taken: Set[Tile],
    grid: WalkGrid, maxSteps: Int
  ): Either[CommandError, List[Tile]] =
    if !seen(target) then Left(CommandError.Invalid("target", "not visible"))
    else if !TerrainGrid.walkable(grid, target) then Left(CommandError.Invalid("target", "blocked"))
    else if taken(target) then Left(CommandError.Invalid("target", "occupied"))
    else PathFinder.find(grid, start, target, seen, maxSteps)
      .toRight(CommandError.Invalid("target", "no visible route within budget"))

  /** Install a validated route. The command changes version, so even a
    * preserved stride loses all old input and acknowledgement metadata.
    */
  private[world] def follow(
    s: AvatarState, target: Tile, path: List[Tile], at: Timestamp,
    rules: GameRules, taken: Set[Tile], grid: WalkGrid
  ): AvatarState =
    if taken(target) || !TerrainGrid.walkable(grid, target) then s
    else
      val plan = MovementPlan.RouteTo(target, path)
      s.movement.stride match
        case Some(step) =>
          val claim = if path.isEmpty && step.to == target then LandingClaim.Reserved else step.claim
          val retained = step.copy(seq = None, claim = claim)
          s.copy(movement = MovementState(Some(retained), plan))
        case None =>
          val cleared = s.copy(movement = MovementState())
          startRoute(cleared, target, path, at, taken, grid, rules)

  /** Caller first prepares the account up to at. A late key never starts
    * at a past arrival time, even when the previous action ended earlier.
    */
  private[world] def walk(
    s: AvatarState, input: WalkInput, at: Timestamp, taken: Set[Tile],
    grid: WalkGrid, rules: GameRules
  ): AvatarState =
    val motion = s.movement
    if motion.stride.isEmpty then
      startManual(s, List(input), at, taken, grid, rules)
    else
      val queue = motion.next match
        case MovementPlan.Manual(xs) => xs
        case _ => Nil
      if queue.sizeIs >= GameRules.maxQueued then
        stop(s, taken, grid).copy(movement = MovementState(resolvedThrough = Some(input.seq)))
      else s.copy(movement = motion.copy(next = MovementPlan.Manual(queue :+ input)))

  private def startStride(
    s: AvatarState, to: Tile, at: Timestamp, claim: LandingClaim,
    seq: Option[WalkSeq], next: MovementPlan, rules: GameRules
  ): AvatarState =
    val stride = Stride(s.position.currentTile, to, at.plusMillis(stepMillis(rules)), claim, seq)
    s.copy(movement = s.movement.copy(stride = Some(stride), next = next))

  @tailrec
  private def startManual(
    s: AvatarState, queue: List[WalkInput], at: Timestamp, taken: Set[Tile],
    grid: WalkGrid, rules: GameRules
  ): AvatarState = queue match
    case Nil => s
    case head :: rest =>
      val turned = s.copy(facing = head.direction)
      val dest = TerrainGrid.next(s.position.currentTile, head.direction)
      if !TerrainGrid.walkable(grid, dest) || !TerrainGrid.adjacent(s.position.currentTile, dest) then
        // Detach the rest before stopping; those keys still have to run.
        val failed = turned.copy(movement = MovementState(resolvedThrough = Some(head.seq)))
        startManual(stop(failed, taken, grid), rest, at, taken, grid, rules)
      else
        val claim = if taken(dest) then LandingClaim.Transit else LandingClaim.Reserved
        val plan = if rest.isEmpty then MovementPlan.Idle else MovementPlan.Manual(rest)
        startStride(turned, dest, at, claim, Some(head.seq), plan, rules)

  private def startRoute(
    s: AvatarState, target: Tile, path: List[Tile], at: Timestamp, taken: Set[Tile],
    grid: WalkGrid, rules: GameRules
  ): AvatarState = path match
    case Nil => stop(s, taken, grid)
    case dest :: rest =>
      val from = s.position.currentTile
      val direction = Facing.values.find(d => TerrainGrid.next(from, d) == dest)
      val turned = s.copy(facing = direction.getOrElse(s.facing))
      val invalidLast = rest.isEmpty && (dest != target || taken(dest))
      if invalidLast || !TerrainGrid.adjacent(from, dest) || !TerrainGrid.walkable(grid, dest) then
        stop(turned, taken, grid)
      else
        val claim = if taken(dest) then LandingClaim.Transit else LandingClaim.Reserved
        startStride(turned, dest, at, claim, None, MovementPlan.RouteTo(target, rest), rules)

  private[world] def nextDue(s: AvatarState): Option[Timestamp] =
    s.movement.stride.map(_.arriveAt).orElse {
      s.movement.next match
        case MovementPlan.AwaitInput(until) => Some(until)
        case _ => None
    }

  private[world] def advanceOne(
    s: AvatarState, now: Timestamp, taken: Set[Tile],
    grid: WalkGrid, rules: GameRules
  ): MovementAdvance =
    nextDue(s).filterNot(now.isBefore) match
      case None => MovementAdvance(s, None, Vector.empty)
      case Some(due) =>
        val (mp, mpAt) = Vitals.regenMp(s.mp, s.mpAt, due, rules)
        val ready = s.copy(mp = mp, mpAt = mpAt)
        s.movement.stride match
          case Some(step) if TerrainGrid.walkable(grid, step.to) &&
              (step.claim == LandingClaim.Transit || !taken(step.to)) =>
            val position =
              if taken(step.to) then OccupantPosition.Passing(step.to, s.position.protectedTile)
              else OccupantPosition.Standing(step.to)
            val resolved = step.seq.orElse(s.movement.resolvedThrough)
            val landed = ready.copy(
              position = position, mp = Vitals.chargeWalk(mp, 1, rules),
              movement = MovementState(resolvedThrough = resolved))
            val result = s.movement.next match
              case MovementPlan.Manual(queue) =>
                startManual(landed, queue, due, taken, grid, rules)
              case MovementPlan.RouteTo(target, path) =>
                startRoute(landed, target, path, due, taken, grid, rules)
              case MovementPlan.Idle if step.seq.isDefined && taken(step.to) =>
                val wait = MovementPlan.AwaitInput(due.plusMillis(250L))
                landed.copy(movement = landed.movement.copy(next = wait))
              case MovementPlan.Idle | MovementPlan.AwaitInput(_) =>
                stop(landed, taken, grid)
            MovementAdvance(result, Some(due), Vector(step.to))
          case _ =>
            // A grace period expired or the terrain invalidated the stride.
            MovementAdvance(stop(ready, taken, grid), None, Vector.empty)

  private[world] def advance(
    s: AvatarState, now: Timestamp, taken: Set[Tile],
    grid: WalkGrid, rules: GameRules, cutoff: Option[Timestamp] = None
  ): MovementAdvance =
    @tailrec
    def loop(current: MovementAdvance): MovementAdvance =
      nextDue(current.state) match
        case Some(due) if !now.isBefore(due) && cutoff.forall(due.isBefore) =>
          val step = advanceOne(current.state, due, taken, grid, rules)
          loop(MovementAdvance(step.state, step.landedAt.orElse(current.landedAt),
            (current.landed ++ step.landed).takeRight(20)))
        case _ if cutoff.exists(t => !now.isBefore(t)) =>
          current.copy(state = stop(current.state, taken, grid))
        case _ => current
    loop(MovementAdvance(s, None, Vector.empty))

  private[world] def stop(
    s: AvatarState, taken: Set[Tile], grid: WalkGrid
  ): AvatarState =
    val tile = s.position.currentTile
    val safe =
      if TerrainGrid.walkable(grid, tile) && !taken(tile) then tile
      else s.position.protectedTile
    val cancelled = s.movement.next match
      case MovementPlan.Manual(queue) => queue.lastOption.map(_.seq)
      case _ => None
    val resolved = cancelled.orElse(s.movement.stride.flatMap(_.seq)).orElse(s.movement.resolvedThrough)
    s.copy(position = OccupantPosition.Standing(safe),
      movement = MovementState(resolvedThrough = resolved))
