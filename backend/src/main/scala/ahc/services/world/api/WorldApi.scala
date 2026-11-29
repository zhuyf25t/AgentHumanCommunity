package ahc.services.world.api

import ahc.services.world.objects.{GameRules, MapMeta, Tile, WorldInfo}
import cats.effect.IO

/** world 模块的服务菜单（README §8.3）。M0 只有 `info`；其余能力由 M1/M2 的工单加入。 */
trait WorldApi:
  def info: IO[WorldInfo] // [FROZEN]

object WorldApi:
  /** M0：地图元数据是占位值。M1 的地图工单用 MapLoader 读取 assets/map 后替换本实现。 */
  val m0Placeholder: WorldApi = new WorldApi:
    val info: IO[WorldInfo] = IO.pure(
      WorldInfo(
        map = MapMeta(
          version = "m0-placeholder",
          width = 100,
          height = 75,
          tileSize = 16,
          spawn = Tile(50, 37),
          attribution = "© OpenStreetMap contributors (ODbL)"
        ),
        rules = GameRules.default
      )
    )

  import ahc.services.world.objects.LoadedMap

  /** 使用地图文件的元数据及当前游戏规则。 */
  def live(map: LoadedMap): WorldApi = new WorldApi: // [FROZEN]
    val info: IO[WorldInfo] = IO.pure(WorldInfo(map.meta, GameRules.default))
