package services.world.utils

import scala.collection.mutable
import services.world.objects.{Facing, Tile, WalkGrid}

private[world] object PathFinder:
  private[world] def find(
    grid: WalkGrid, from: Tile, to: Tile, visible: Set[Tile], maxSteps: Int
  ): Option[List[Tile]] =
    search(grid, from, to, visible.contains, maxSteps)

  private[world] def acrossMap(grid: WalkGrid, from: Tile, to: Tile): Option[List[Tile]] =
    search(grid, from, to, _ => true, grid.cells.size)

  /** A* on four cardinal edges. Occupants can be passed, so only terrain
    * and the caller's visibility restriction affect graph connectivity.
    */
  private[world] def search(
    grid: WalkGrid, from: Tile, to: Tile, allowed: Tile => Boolean, maxSteps: Int
  ): Option[List[Tile]] =
    def valid(t: Tile): Boolean = TerrainGrid.walkable(grid, t) && allowed(t)
    def estimate(t: Tile): Long = (t.x.toLong - to.x).abs + (t.y.toLong - to.y).abs
    if !valid(from) || !valid(to) || estimate(from) > maxSteps then None
    else if from == to then Some(Nil)
    else
      // The priority queue is a max-heap. Reverse the complete ordering
      // so that ties favor the smaller remaining distance, then y and x.
      val smallestFirst = Ordering.by[(Tile, Int), (Long, Long, Int, Int)] {
        case (p, cost) =>
          val left = estimate(p)
          (cost + left, left, p.y, p.x)
      }.reverse
      val open = mutable.PriorityQueue.empty[(Tile, Int)](smallestFirst)
      val best = mutable.HashMap(from -> 0)
      val previous = mutable.HashMap.empty[Tile, Tile]
      open.enqueue((from, 0))
      while open.nonEmpty do
        val (p, cost) = open.dequeue()
        if best.get(p).contains(cost) then
          if p == to then
            var path = List.empty[Tile]
            var current = to
            while current != from do
              path = current :: path
              current = previous(current)
            return Some(path)
          val steps = cost + 1
          Facing.values.foreach { facing =>
            val next = TerrainGrid.next(p, facing)
            if steps + estimate(next) <= maxSteps &&
                best.get(next).forall(_ > steps) && valid(next) then
              previous.update(next, p)
              best.update(next, steps)
              open.enqueue((next, steps))
          }
      None
