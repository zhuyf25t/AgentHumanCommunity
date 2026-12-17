package services.world.objects


final case class LoadedMap(
  scene: SceneId,
  zoneId: ZoneId,
  grid: WalkGrid,
  tileSizePx: Int,
  attribution: String,
  referenceTile: Tile,
  reachable: Set[Tile]
):
  def meta: MapMeta =
    MapMeta(
      scene, zoneId,
      grid.width, grid.height, tileSizePx, attribution
    )
