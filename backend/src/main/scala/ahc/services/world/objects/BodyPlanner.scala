package ahc.services.world.objects

import ahc.shared.SharedTypes.Timestamp

/** In-memory planning state. The world's ordinary movement queue executes every selected segment. */
private[ahc] final case class BodyState(mode: BodyMode = BodyMode.Idle, visited: Vector[Tile] = Vector.empty,
                                        due: Option[Timestamp] = None, missingSince: Option[Timestamp] = None,
                                        wanderingTo: Option[Tile] = None, crowdCenter: Option[(Double, Double)] = None)

private[ahc] final case class BodyScene(people: Set[Tile], followed: Option[Tile], circle: Option[Tile],
                                        openCircles: Set[Tile], occupied: Set[Tile])

private[ahc] final case class BodyStep(body: BodyState, avatar: AvatarState, done: Option[String] = None)

private[ahc] object BodyPlanner:
  def advance(previous: BodyState, avatar: AvatarState, grid: WalkGrid, seen: Set[Tile], scene: BodyScene,
              now: Timestamp, rules: GameRules, seed: Int): BodyStep =
    val here = avatar.tile
    val visited = if previous.visited.lastOption.contains(here) then previous.visited else (previous.visited :+ here).takeRight(20)
    val body = previous.copy(visited = visited, crowdCenter = previous.crowdCenter.filter(_ => scene.people.nonEmpty))
    val busy = avatar.stride.isDefined
    val ready = !body.due.exists(now.isBefore)
    val salt = seed ^ now.instant.toEpochMilli.hashCode
    def jitter(t: Tile): Int = scala.util.hashing.MurmurHash3.mix(salt, t.hashCode)
    def keep = BodyStep(body, avatar)
    def pause(seconds: Int) = BodyStep(body.copy(due = Some(now.plusSeconds(seconds)), wanderingTo = None), avatar)
    def stop = if busy then Movement.stop(avatar, scene.occupied, grid) else avatar
    def done(reason: String) = BodyStep(BodyState(), stop, Some(reason))
    lazy val free = seen.iterator.filter(t => t != here && grid.isWalkable(t) && !scene.occupied(t)).toVector

    // A step can leave the crowd's four-tile radius between two legal endpoints when
    // the nearest person changes. One common neighbor covers the entire straight step.
    def withinCrowdRadius(path: List[Tile]): Boolean =
      val start = avatar.stride.fold(here)(_.to)
      (start :: path).iterator.zip(path.iterator).forall { (from, to) =>
        scene.people.exists(p => from.distanceTo(p) <= 4 && to.distanceTo(p) <= 4)
      }

    def segment(choices: Iterable[Tile], wander: Boolean = false, reevaluate: Option[Timestamp] = None,
                acceptPath: List[Tile] => Boolean = _ => true): BodyStep =
      choices.iterator.flatMap { target =>
        Movement.route(avatar, target, seen, scene.occupied, grid, rules).toOption.filter(path => path.nonEmpty && acceptPath(path)).map { path =>
          BodyStep(body.copy(due = reevaluate, missingSince = None, wanderingTo = Option.when(wander)(target), crowdCenter = None),
            Movement.follow(avatar, target, path, now, rules))
        }
      }.nextOption().getOrElse(pause(1))

    def toward(target: Tile): BodyStep =
      PathFinder.acrossMap(grid, here, target) match
        case None => done("unreachable")
        case Some(path) => segment(path.reverseIterator.filter(t => seen(t) && !scene.occupied(t)).toList)

    def wander(): BodyStep =
      if busy then keep
      else body.wanderingTo match
        case Some(goal) if goal == here => pause(1 + Math.floorMod(jitter(here), 3))
        case Some(_) => pause(1)
        case None if !ready => keep
        case None =>
          val choices = free.filter(t => t.distanceTo(here) >= 4 && t.distanceTo(here) <= 10)
            .sortBy(t => (-visited.iterator.map(_.distanceTo(t)).min, jitter(t), t.y, t.x))
          segment(choices, wander = true)

    def mingle(nearest: Tile => Double, cx: Double, cy: Double): AvatarState =
      val near = seen.filter(t => nearest(t) <= 4 && !scene.occupied(t)) + here
      def steps(t: Tile): Int = math.abs(here.x - t.x) + math.abs(here.y - t.y)
      val targets = near.iterator.filter { t =>
        val radius = math.hypot(t.x - cx, t.y - cy)
        t != here && steps(t) <= 3 && radius >= 1 && radius <= 4 && grid.isWalkable(t)
      }.toVector.sortBy(t => (-steps(t), visited.contains(t), jitter(t), t.y, t.x))
      // A neighboring player can move a tile before the next decision. Prefer a route
      // with a one-tile margin on both the personal space and the outer distance limit.
      def routeWithin(area: Set[Tile]): Option[AvatarState] =
        targets.iterator.filter(area).flatMap { t =>
          PathFinder.find(grid, here, t, area, 3).filter(withinCrowdRadius).map(path => Movement.follow(avatar, t, path, now, rules))
        }.nextOption()
      val buffered = near.filter(t => nearest(t) > 1 && nearest(t) <= 3) + here
      val clear = buffered.filter(t => nearest(t) >= 2) + here
      routeWithin(clear).orElse(routeWithin(buffered)).orElse(routeWithin(near)).getOrElse(avatar)

    body.mode match
      case BodyMode.Idle => keep
      case BodyMode.Wander => wander()
      case BodyMode.SeekCrowd if scene.people.isEmpty => wander()
      case BodyMode.SeekCrowd =>
        def nearest(t: Tile) = scene.people.iterator.map(_.distanceTo(t)).min
        def currentCenter = (scene.people.iterator.map(_.x.toDouble).sum / scene.people.size,
          scene.people.iterator.map(_.y.toDouble).sum / scene.people.size)
        if nearest(here) <= 3 then
          val refresh = body.crowdCenter.isEmpty || ready
          val center = if refresh then currentCenter else body.crowdCenter.get
          val nextBody = if refresh then
            val interval = 1200L + Math.floorMod(jitter(here), 1301)
            body.copy(due = Some(Timestamp.fromInstant(now.instant.plusMillis(interval))),
              crowdCenter = Some(center), wanderingTo = None)
          else body
          BodyStep(nextBody, if busy then avatar else mingle(nearest, center._1, center._2))
        else if !ready && (busy || body.crowdCenter.isEmpty) then keep
        else
          val (cx, cy) = currentCenter
          val closestCircle = scene.openCircles.minByOption(c => (here.distanceTo(c), c.y, c.x))
          def attraction(t: Tile) =
            if closestCircle.exists(_.distanceTo(here) < math.hypot(cx - here.x, cy - here.y)) then closestCircle.get.distanceTo(t)
            else math.hypot(cx - t.x, cy - t.y)
          val targets = free.filter(t => nearest(t) >= 2 && nearest(t) <= 3)
            .sortBy(t => (attraction(t), here.distanceTo(t), t.y, t.x))
          val alreadyWithinFour = nearest(here) <= 4
          segment(targets, reevaluate = Some(now.plusSeconds(3)), acceptPath = path => !alreadyWithinFour || withinCrowdRadius(path))
      case BodyMode.Follow(_) => scene.followed match
        case None =>
          val since = body.missingSince.getOrElse(now)
          if !now.isBefore(since.plusSeconds(10)) then done("lost")
          else BodyStep(body.copy(missingSince = Some(since), due = None), stop)
        case Some(peer) if here.distanceTo(peer) <= 2.5 =>
          BodyStep(body.copy(missingSince = None, due = None), stop)
        case Some(peer) if !ready || (busy && avatar.target.exists(_.distanceTo(peer) <= 3)) =>
          BodyStep(body.copy(missingSince = None), avatar)
        case Some(peer) =>
          val choices = free.filter(_.distanceTo(peer) <= 3)
            .sortBy(t => (math.abs(t.distanceTo(peer) - 2), here.distanceTo(t), t.y, t.x))
          segment(choices)
      case BodyMode.Stay(_) => scene.circle match
        case None => done("dissolved")
        case Some(center) if here.distanceTo(center) <= rules.circleRadius - 1 => BodyStep(body, stop)
        case Some(_) if busy || !ready => keep
        case Some(center) =>
          val interior = free.filter(_.distanceTo(center) <= rules.circleRadius - 1)
          if interior.nonEmpty then segment(interior.sortBy(t => (here.distanceTo(t), t.y, t.x)))
          else if !seen(center) then
            val approaches = for
              y <- math.max(0, center.y - rules.circleRadius.toInt) to math.min(grid.height - 1, center.y + rules.circleRadius.toInt)
              x <- math.max(0, center.x - rules.circleRadius.toInt) to math.min(grid.width - 1, center.x + rules.circleRadius.toInt)
              t = Tile(x, y) if t.distanceTo(center) <= rules.circleRadius - 1 && grid.isWalkable(t)
            yield t
            val path = approaches.sortBy(t => (here.distanceTo(t), t.y, t.x)).iterator
              .flatMap(t => PathFinder.acrossMap(grid, here, t)).nextOption()
            path.fold(pause(1))(p => segment(p.reverseIterator.filter(seen).toList))
          else pause(1)
      case BodyMode.GoTo(target) =>
        if here == target && !busy then done("arrived")
        else if busy || !ready then keep
        else if seen(target) && scene.occupied(target) then pause(1)
        else toward(target)
