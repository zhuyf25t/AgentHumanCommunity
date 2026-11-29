package ahc.services.world.objects

import io.circe.Codec
import sttp.tapir.Schema

/** 地图元数据（README §7.4）。`attribution` 是 OpenStreetMap 的 ODbL 署名，前端必须显示。 */
final case class MapMeta( // [FROZEN]
    version: String,
    width: Int,
    height: Int,
    tileSize: Int,
    spawn: Tile,
    attribution: String
) derives Codec.AsObject, Schema

/** `GET world/info` 的输出：地图 + 全部数值。 */
final case class WorldInfo(map: MapMeta, rules: GameRules) derives Codec.AsObject, Schema // [FROZEN]
