package ahc.services.world.routes

import ahc.services.world.api.WorldApi
import ahc.services.world.objects.WorldInfo
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
import cats.effect.IO
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

/** world 模块的端点（README §8.3）。M0 只有 `info`。 */
object WorldRoutes:

  val info: PublicEndpoint[Unit, CommandError, WorldInfo, Any] = // [FROZEN]
    endpoint.get
      .in("api" / "v1" / "world" / "info")
      .errorOut(CommandError.output)
      .out(jsonBody[WorldInfo])
      .tag("world")
      .tag(ApiTags.agentTool)
      .summary("世界信息")
      .description("返回地图元数据与全部游戏数值（MP 花费、视野大小、距离、计时）。所有数值以此为准，不要自行假设。")

  val endpoints: List[AnyEndpoint] = List(info)

  def serverEndpoints(world: WorldApi): List[ServerEndpoint[Any, IO]] =
    List(info.serverLogicSuccess[IO](_ => world.info))
