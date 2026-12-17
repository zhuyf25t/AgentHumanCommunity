package services.world.utils

import scala.util.hashing.MurmurHash3
import services.identity.objects.AccountId
import services.system.objects.Timestamp
import services.world.objects.*

private[world] object BodyPlanner:
  /** Consume each settlement exactly once, before selecting another action. */
  private[world] def record(body: BodyState, landed: Vector[Tile]): BodyState =
    def append(visited: Vector[Tile]): Vector[Tile] =
      landed.foldLeft(visited) { (history, tile) =>
        if history.lastOption.contains(tile) then history else history :+ tile
      }.takeRight(20)
    def update(progress: Roaming): Roaming = progress match
      case Roaming.Choosing(xs) => Roaming.Choosing(append(xs))
      case Roaming.Wandering(xs, goal) => Roaming.Wandering(append(xs), goal)
      case Roaming.Waiting(xs, until) => Roaming.Waiting(append(xs), until)
    body match
      case BodyState.Wander(progress) => BodyState.Wander(update(progress))
      case BodyState.SeekCrowd(progress) => BodyState.SeekCrowd(update(progress))
      case other => other

  private[world] def advance(
    previous: BodyState, avatar: AvatarState, grid: WalkGrid, seen: Set[Tile],
    scene: BodyScene, now: Timestamp, rules: GameRules, seed: Int
  ): BodyStep =
    new Planning(avatar, grid, seen, scene, now, rules, seed).decide(previous)

  private[world] def toward(
    grid: WalkGrid, from: Tile, goal: Tile, seen: Set[Tile], taken: Set[Tile]
  ): Option[List[Tile]] =
    PathFinder.acrossMap(grid, from, goal)
      .flatMap(path => visibleSegment(grid, from, path, seen, taken, GameRules.default.moveMaxSteps))

  /** A static route gives candidate endpoints only. A second search must
    * prove every step of the segment is visible at planning time.
    */
  private def visibleSegment(
    grid: WalkGrid, from: Tile, route: List[Tile], seen: Set[Tile], taken: Set[Tile], limit: Int
  ): Option[List[Tile]] =
    route.reverseIterator.filter(t => seen(t) && !taken(t))
      .flatMap(t => Movement.routeFrom(from, t, seen, taken, grid, limit).toOption)
      .nextOption()

  private[world] def withinCrowd(
    from: Tile, path: List[Tile], people: Map[AccountId, Tile]
  ): Boolean =
    (from :: path).iterator.zip(path.iterator).forall { (a, b) =>
      people.valuesIterator.exists { p =>
        TerrainGrid.distance(a, p) <= 4.0 && TerrainGrid.distance(b, p) <= 4.0
      }
    }

  /** Per-decision context. It never outlives the immutable world draft
    * whose occupied set was used to choose and reserve the first stride.
    */
  private final class Planning(
    avatar: AvatarState, grid: WalkGrid, seen: Set[Tile], scene: BodyScene,
    now: Timestamp, rules: GameRules, seed: Int
  ):
    private val here = avatar.location.tile
    private val occupied = scene.occupied
    private val step = avatar.movement.stride
    private val start = step.fold(here)(_.to)
    private val salt = MurmurHash3.mix(seed, now.toInstant.hashCode())
    private lazy val stopped = Movement.stop(avatar, occupied, grid)
    private lazy val candidates = seen.iterator.filter { t =>
      t != start && !occupied(t) && TerrainGrid.walkable(grid, t)
    }.toVector

    private def tie(t: Tile): (Int, Int, Int) =
      (MurmurHash3.mix(MurmurHash3.mix(salt, t.x), t.y), t.y, t.x)

    private def delay(min: Int, max: Int): Timestamp =
      now.plusMillis(min.toLong + Math.floorMod(salt, max - min + 1))

    private def travel(path: List[Tile]): AvatarState =
      path.lastOption.fold(avatar) { dest =>
        Movement.follow(avatar, dest, path, now, rules, occupied, grid)
      }

    private def choose(
      targets: Vector[Tile],
      maxSteps: Int = rules.moveMaxSteps,
      acceptable: List[Tile] => Boolean = _ => true
    ): Option[List[Tile]] =
      targets.iterator.flatMap { dest =>
        Movement.routeFrom(start, dest, seen, occupied, grid, maxSteps).toOption
          .filter(path => path.nonEmpty && acceptable(path))
      }.nextOption()

    private def segment(path: List[Tile]): Option[List[Tile]] =
      visibleSegment(grid, start, path, seen, occupied, rules.moveMaxSteps)

    private[world] def decide(body: BodyState): BodyStep = body match
      case BodyState.Idle => BodyStep.Continue(body, avatar)
      case BodyState.Wander(progress) => wander(progress, BodyState.Wander.apply)
      case BodyState.SeekCrowd(progress) =>
        if scene.people.isEmpty then wander(progress, BodyState.SeekCrowd.apply)
        else seek(progress)
      case follow @ BodyState.Follow(account, _, _) =>
        scene.people.get(account) match
          case None =>
            val lostAt = follow.missingSince.getOrElse(now)
            if !now.isBefore(lostAt.plusSeconds(10L)) then BodyStep.Finished(stopped, BodyDoneReason.Lost)
            else BodyStep.Continue(follow.copy(missingSince = Some(lostAt)), stopped)
          case Some(target) =>
            BodyStep.Continue(follow.copy(missingSince = None), track(target))
      case BodyState.Stay(circle) =>
        scene.circles.get(circle) match
          case None => BodyStep.Finished(stopped, BodyDoneReason.Dissolved)
          case Some(landmark) =>
            val center = landmark match
              case CircleLandmark.AnchorOnly(location) => location
              case CircleLandmark.Seekable(location) => location
            BodyStep.Continue(body, if center.scene == avatar.scene then stay(center.tile) else stopped)
      case BodyState.GoTo(goal) =>
        if step.nonEmpty then BodyStep.Continue(body, avatar)
        else if stopped.position == OccupantPosition.Standing(goal) && !occupied(goal) then
          BodyStep.Finished(stopped, BodyDoneReason.Arrived)
        else
          PathFinder.acrossMap(grid, here, goal) match
            case None => BodyStep.Finished(stopped, BodyDoneReason.Unreachable)
            case Some(route) => BodyStep.Continue(body, segment(route).fold(stopped)(travel))

    private def track(target: Tile): AvatarState =
      def distance(t: Tile): Double = TerrainGrid.distance(t, target)
      if distance(here) <= 2.5 then stopped
      else avatar.movement.next match
        case MovementPlan.RouteTo(goal, _) if distance(goal) <= 2.5 && !occupied(goal) => avatar
        case _ if step.nonEmpty && distance(start) <= 2.5 => avatar
        case _ =>
          val goals = candidates.filter(t => distance(t) < distance(start))
            .sortBy(t => ((distance(t) - 2.0).abs, TerrainGrid.distance(start, t), tie(t)))
          choose(goals).fold(stopped)(travel)

    private def stay(center: Tile): AvatarState =
      val radius = (rules.circleRadius - 1.0).max(0.0)
      if TerrainGrid.distance(here, center) <= radius && !occupied(here) then stopped
      else if step.nonEmpty then avatar
      else
        val span = math.ceil(radius).toInt
        val lowX = (center.x.toLong - span).max(0L).toInt
        val lowY = (center.y.toLong - span).max(0L).toInt
        val highX = (center.x.toLong + span).min(grid.width - 1L).toInt
        val highY = (center.y.toLong + span).min(grid.height - 1L).toInt
        val goals = for
          y <- lowY to highY
          x <- lowX to highX
          point = Tile(x, y)
          if TerrainGrid.distance(point, center) <= radius &&
            !occupied(point) && TerrainGrid.walkable(grid, point)
        yield point
        goals.sortBy(t => (TerrainGrid.distance(here, t), tie(t)))
          .iterator.flatMap(t => PathFinder.acrossMap(grid, here, t).flatMap(segment))
          .nextOption().fold(stopped)(travel)

    private def wander(progress: Roaming, mode: Roaming => BodyState): BodyStep =
      def waitAt(history: Vector[Tile], until: Timestamp): BodyStep =
        BodyStep.Continue(mode(Roaming.Waiting(history, until)), stopped)
      def select(history: Vector[Tile]): BodyStep =
        val goals = candidates.filter { t =>
          val distance = TerrainGrid.distance(here, t)
          distance >= 4.0 && distance <= 10.0
        }.sortBy { t =>
          val recent = history.iterator.map(p => TerrainGrid.distance(t, p)).minOption.getOrElse(0.0)
          (-recent, tie(t))
        }
        choose(goals) match
          case Some(path) => BodyStep.Continue(mode(Roaming.Wandering(history, path.last)), travel(path))
          case None => waitAt(history, now.plusSeconds(1L))
      if step.nonEmpty then BodyStep.Continue(mode(progress), avatar)
      else progress match
        case Roaming.Choosing(history) => select(history)
        case Roaming.Wandering(history, goal) =>
          val atGoal = stopped.position == OccupantPosition.Standing(goal)
          waitAt(history, if atGoal then delay(1000, 3000) else now.plusSeconds(1L))
        case Roaming.Waiting(history, until) =>
          if now.isBefore(until) then BodyStep.Continue(mode(progress), avatar)
          else select(history)

    private def seek(progress: Roaming): BodyStep =
      progress match
        case Roaming.Waiting(_, until) if now.isBefore(until) =>
          BodyStep.Continue(BodyState.SeekCrowd(progress), avatar)
        case _ =>
          val history = progress match
            case Roaming.Choosing(xs) => xs
            case Roaming.Wandering(xs, _) => xs
            case Roaming.Waiting(xs, _) => xs
          val near = closest(here) <= 3.0
          val until = if near then delay(1200, 2500) else now.plusSeconds(3L)
          val route = if near then mingle(history) else approach()
          BodyStep.Continue(BodyState.SeekCrowd(Roaming.Waiting(history, until)),
            route.fold(stopped)(travel))

    private def closest(t: Tile): Double =
      scene.people.valuesIterator.map(p => TerrainGrid.distance(t, p)).min

    // Sum by account, so two occupants on the same tile both contribute.
    private lazy val centroid =
      val people = scene.people.values
      val n = people.size.toDouble
      (people.iterator.map(_.x.toLong).sum / n, people.iterator.map(_.y.toLong).sum / n)

    private def toCenter(t: Tile): Double =
      math.hypot(t.x - centroid._1, t.y - centroid._2)

    private def approach(): Option[List[Tile]] =
      val closer = scene.circles.valuesIterator.collect {
        case CircleLandmark.Seekable(location)
            if location.scene == avatar.scene && seen(location.tile) &&
              TerrainGrid.distance(here, location.tile) < toCenter(here) => location.tile
      }.minByOption(t => (TerrainGrid.distance(here, t), tie(t)))
      def distance(t: Tile): Double = closer.fold(toCenter(t))(p => TerrainGrid.distance(p, t))
      val goals = candidates.filter(t => distance(t) < distance(here) || closest(t) < closest(here))
        .sortBy { t =>
          val nearest = closest(t)
          (if nearest >= 2.0 && nearest <= 3.0 then 0 else 1,
            distance(t), (nearest - 2.5).abs, tie(t))
        }
      choose(goals)

    private def mingle(history: Vector[Tile]): Option[List[Tile]] =
      val limit = rules.moveMaxSteps.min(3)
      val goals = candidates.filter { t =>
        TerrainGrid.distance(start, t) <= limit && closest(t) >= 1.0 && closest(t) <= 4.0
      }.sortBy { t =>
        val nearest = closest(t)
        (if nearest >= 2.0 && nearest <= 3.0 then 0 else 1,
          history.contains(t), toCenter(t), tie(t))
      }
      choose(goals, limit, path =>
        withinCrowd(start, path, scene.people) && path.forall(t => closest(t) >= 1.0))
