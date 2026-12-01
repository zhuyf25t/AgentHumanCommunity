package ahc.services.world.objects

import scala.collection.mutable

object PathFinder:
  /** Four-neighbour A*, restricted to the tiles visible when the request was accepted. */
  def find(grid: WalkGrid, from: Tile, to: Tile, visible: Set[Tile], maxSteps: Int): Option[List[Tile]] =
    search(grid, from, to, visible, maxSteps)

  private[world] def acrossMap(grid: WalkGrid, from: Tile, to: Tile): Option[List[Tile]] =
    search(grid, from, to, grid.isWalkable, grid.width * grid.height)

  private def search(grid: WalkGrid, from: Tile, to: Tile, visible: Tile => Boolean, maxSteps: Int): Option[List[Tile]] =
    def distance(tile: Tile): Int = math.abs(tile.x - to.x) + math.abs(tile.y - to.y)
    if !visible(from) || !visible(to) || !grid.isWalkable(to) || distance(from) > maxSteps then return None
    val order = Ordering.by[(Tile, Int), (Int, Int, Int, Int)] { (tile, steps) =>
      (steps + distance(tile), distance(tile), tile.y, tile.x)
    }.reverse
    val open = mutable.PriorityQueue((from, 0))(using order)
    val cost = mutable.Map(from -> 0)
    val parent = mutable.Map.empty[Tile, Tile]
    while open.nonEmpty do
      val (current, steps) = open.dequeue()
      if current == to then
        var tile = to
        var path = List.empty[Tile]
        while tile != from do
          path = tile :: path
          tile = parent(tile)
        return Some(path)
      if steps == cost(current) then
        for dir <- Facing.values do
          val next = current.next(dir)
          val nextCost = steps + 1
          if visible(next) && grid.isWalkable(next) && nextCost + distance(next) <= maxSteps &&
              nextCost < cost.getOrElse(next, Int.MaxValue) then
            parent(next) = current
            cost(next) = nextCost
            open.enqueue((next, nextCost))
    None
