package ahc.services.world.routes

import ahc.infrastructure.Auth
import ahc.services.realtime.api.Gateway
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.{AgentGate, DelegationRequest, SelfStatus, TeleportRequest, WorldInfo}
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
import cats.effect.IO
import sttp.model.StatusCode
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

/** world 模块的端点（README §8.3）。 */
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

  val teleport = endpoint.post
    .in("api" / "v1" / "world" / "teleport")
    .securityIn(Auth.credentials)
    .in(jsonBody[TeleportRequest])
    .errorOut(CommandError.output)
    .errorOutVariantPrepend[CommandError](
      oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
    )
    .out(jsonBody[SelfStatus])
    .tag("world")
    .tag(ApiTags.agentTool)
    .summary("穿越到目标格")
    .description("角色须已进入世界，目标须为地图内可行走的格子。费用为 min(teleportMaxCost, teleportBaseCost + teleportCostPerTile × 当前位置到目标格中心的欧氏距离)，数值见 world/info。MP 须足额，请携带 X-AHC-CSRF: 1。")

  val delegation = endpoint.post
    .in("api" / "v1" / "world" / "delegation")
    .securityIn(Auth.credentials)
    .in(jsonBody[DelegationRequest])
    .errorOut(CommandError.output)
    .errorOutVariantPrepend[CommandError](
      oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
    )
    .out(jsonBody[AgentGate])
    .tag("world")
    .summary("切换托管设置")
    .description("使用人类会话选择 Human 或 Agent，返回更新后的闸门状态。需携带 X-AHC-CSRF: 1。")

  val endpoints: List[AnyEndpoint] = List(info, teleport, delegation)

  def serverEndpoints(auth: Auth, world: WorldApi, gateway: Gateway): List[ServerEndpoint[Any, IO]] = List(
    info.serverLogicSuccess[IO](_ => world.info),
    teleport.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => world.teleport(actor, request.target)),
    delegation.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess { actor => request =>
      gateway.setDelegation(actor.account.id, request.delegation)
    }
  )
