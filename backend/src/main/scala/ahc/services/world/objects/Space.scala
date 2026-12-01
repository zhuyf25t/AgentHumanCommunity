package ahc.services.world.objects

import io.circe.Codec
import sttp.tapir.Schema

/** 网格中的一个格子（1 格 = 2 米）：地图、可行走性、寻路、圈心、Agent 的目标坐标、穿越目标（README §7.4）。 */
final case class Tile(x: Int, y: Int) derives Codec.AsObject, Schema: // [FROZEN]
  def distanceTo(other: Tile): Double = math.hypot(other.x.toDouble - x, other.y.toDouble - y)

  def next(dir: Facing): Tile = dir match
    case Facing.N => copy(y = y - 1)
    case Facing.E => copy(x = x + 1)
    case Facing.S => copy(y = y + 1)
    case Facing.W => copy(x = x - 1)
