package ahc.services.world.objects

object Vision:
  def blocksSight(t: Terrain): Boolean = // [FROZEN]
    t == Terrain.Building || t == Terrain.Trees

  /** Bresenham's tie breaking can pick different cells in the reverse direction. */
  private def clearRay(grid: WalkGrid, from: Tile, to: Tile): Boolean =
    var x = from.x
    var y = from.y
    val dx = math.abs(to.x - x)
    val dy = -math.abs(to.y - y)
    val sx = Integer.signum(to.x - x)
    val sy = Integer.signum(to.y - y)
    var error = dx + dy
    while x != to.x || y != to.y do
      val twice = 2 * error
      if twice >= dy then
        error += dy
        x += sx
      if twice <= dx then
        error += dx
        y += sy
      if (x != to.x || y != to.y) && grid.terrainAt(Tile(x, y)).exists(blocksSight) then return false
    true

  def visible(grid: WalkGrid, from: Tile, radius: Int): Set[Tile] = // [FROZEN]
    if radius < 0 || grid.terrainAt(from).isEmpty then Set.empty
    else
      val r = radius.toLong
      (for
        y <- math.max(0L, from.y - r).toInt to math.min(grid.height - 1L, from.y + r).toInt
        x <- math.max(0L, from.x - r).toInt to math.min(grid.width - 1L, from.x + r).toInt
        dx = x.toLong - from.x
        dy = y.toLong - from.y
        if dx * dx + dy * dy <= r * r
        tile = Tile(x, y)
        if clearRay(grid, from, tile) || clearRay(grid, tile, from)
      yield tile).toSet
