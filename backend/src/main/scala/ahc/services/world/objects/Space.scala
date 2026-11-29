package ahc.services.world.objects

import io.circe.Codec
import sttp.tapir.Schema

/** 网格中的一个格子（1 格 = 2 米）：地图、可行走性、寻路、圈心、Agent 的目标坐标、穿越目标（README §7.4）。 */
final case class Tile(x: Int, y: Int) derives Codec.AsObject, Schema: // [FROZEN]
  /** 格子中心的连续坐标。 */
  def center: Pos = Pos(x + 0.5, y + 0.5)

/** 连续坐标（单位：格）：角色的实时位置。 */
final case class Pos(x: Double, y: Double) derives Codec.AsObject, Schema: // [FROZEN]
  /** 所在的格子。 */
  def tile: Tile = Tile(math.floor(x).toInt, math.floor(y).toInt)

  /** 全项目唯一的距离：欧几里得距离（README §2.1）。 */
  def distanceTo(other: Pos): Double = math.hypot(other.x - x, other.y - y)
