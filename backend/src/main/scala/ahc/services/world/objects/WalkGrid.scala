package ahc.services.world.objects

/** TMJ 地形名与各地形的可行走性。 */
enum Terrain(val walkable: Boolean): // [FROZEN]
  case Grass    extends Terrain(true)
  case Path     extends Terrain(true)
  case Road     extends Terrain(true)
  case Plaza    extends Terrain(true)
  case Building extends Terrain(false)
  case Trees    extends Terrain(false)
  case Water    extends Terrain(false)

final class WalkGrid private (val width: Int, val height: Int, cells: IArray[Terrain]): // [FROZEN]
  def terrainAt(tile: Tile): Option[Terrain] =
    if tile.x < 0 || tile.y < 0 || tile.x >= width || tile.y >= height then None
    else Some(cells(tile.y * width + tile.x))

  def isWalkable(tile: Tile): Boolean = terrainAt(tile).exists(_.walkable)

  def counts: Map[Terrain, Int] =
    val totals = Array.fill(Terrain.values.length)(0)
    cells.foreach(terrain => totals(terrain.ordinal) += 1)
    Terrain.values.iterator.map(terrain => terrain -> totals(terrain.ordinal)).toMap

object WalkGrid: // [FROZEN]
  def from(width: Int, height: Int, cells: Seq[Terrain]): Either[String, WalkGrid] =
    if width <= 0 || height <= 0 then Left("地图宽高必须为正数")
    else if width.toLong * height != cells.length then Left("地图格子数与宽高不符")
    else Right(new WalkGrid(width, height, IArray.from(cells)))

final case class LoadedMap(meta: MapMeta, grid: WalkGrid) // [FROZEN]
