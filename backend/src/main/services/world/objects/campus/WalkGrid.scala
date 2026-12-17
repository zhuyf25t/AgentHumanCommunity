package services.world.objects


final case class WalkGrid(
  width: Int,
  height: Int,
  cells: Vector[Terrain],
  portals: Map[Tile, Portal]
)
