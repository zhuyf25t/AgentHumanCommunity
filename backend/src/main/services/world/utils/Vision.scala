package services.world.utils

import services.identity.objects.AccountId
import services.world.objects.{LoadedMap, Terrain, Tile, WalkGrid, WorldState}

private[world] object Vision:
  private[world] def blocksSight(terrain: Terrain): Boolean = terrain match
    case Terrain.Walkable      => false
    case Terrain.Barrier       => false
    case Terrain.OpaqueBarrier => true

  private[world] def visible(grid: WalkGrid, from: Tile, radius: Int): Set[Tile] =
    if radius < 0 || TerrainGrid.cell(grid, from).isEmpty then Set.empty
    else
      val lowX = (from.x - radius).max(0)
      val lowY = (from.y - radius).max(0)
      val highX = (from.x.toLong + radius).min(grid.width - 1L).toInt
      val highY = (from.y.toLong + radius).min(grid.height - 1L).toInt
      val radiusSquared = radius.toLong * radius
      val result = Set.newBuilder[Tile]
      for
        y <- lowY to highY
        x <- lowX to highX
        dx = x.toLong - from.x
        dy = y.toLong - from.y
        if dx * dx + dy * dy <= radiusSquared
        t = Tile(x, y)
        if clearRay(grid, from, t)
      do result += t
      result.result()

  /** 用一个目标格直接筛选可见者，避免为每名旁观者构造整片视野。 */
  private[world] def observers(
    state: WorldState, scene: LoadedMap, target: Tile, radius: Int
  ): Set[AccountId] =
    state.online.iterator.collect {
      case (id, avatar) if avatar.state.scene == scene.scene &&
          TerrainGrid.distance(avatar.state.position.currentTile, target) <= radius &&
          clearRay(scene.grid, avatar.state.position.currentTile, target) => id
    }.toSet

  private[world] def clearRay(grid: WalkGrid, from: Tile, to: Tile): Boolean =
    TerrainGrid.cell(grid, from).nonEmpty && TerrainGrid.cell(grid, to).nonEmpty &&
      (unobstructed(grid, from, to) || unobstructed(grid, to, from))

  // At an exact half-cell tie, the reverse Bresenham traversal tries the
  // other cell. Only intermediate cells obstruct sight, never a door itself.
  private def unobstructed(grid: WalkGrid, from: Tile, to: Tile): Boolean =
    val dx = (to.x.toLong - from.x).abs
    val dy = -(to.y.toLong - from.y).abs
    val sx = Integer.compare(to.x, from.x)
    val sy = Integer.compare(to.y, from.y)
    var x = from.x
    var y = from.y
    var error = dx + dy
    while x != to.x || y != to.y do
      val doubled = error * 2L
      if doubled >= dy then
        x += sx
        error += dy
      if doubled <= dx then
        y += sy
        error += dx
      if (x != to.x || y != to.y) && TerrainGrid.cell(grid, Tile(x, y)).forall(blocksSight) then
        return false
    true
