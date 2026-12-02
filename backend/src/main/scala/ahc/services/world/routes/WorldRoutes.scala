package ahc.services.world.routes

import ahc.infrastructure.Auth
import ahc.services.realtime.api.Gateway
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.{AvatarView, RepelRequest, AgentGate, DelegationRequest, MoveTicket, MoveToRequest, SelfStatus, TeleportRequest, WorldInfo}
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, ApiTags, CommandError}
import cats.effect.IO
import cats.syntax.all.*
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
      .summary("查询世界规则和地图元数据")
      .description("你无需凭证即可查询地图元数据和游戏数值。MP 花费、视野大小、距离和计时以返回的规则为准。" + AgentText.freeQuery)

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
    .summary("穿越到目标格")
    .description(AgentText.csrf + "你须在世界中，目标须为地图内可行走的格子。MP 费用为 teleportBaseCost 加上 teleportCostPerTile 乘以当前位置到目标格中心的欧氏距离，封顶 teleportMaxCost。你须有足够的 MP，费率见 world.info。")

  val moveTo = endpoint.post
    .in("api" / "v1" / "world" / "move-to")
    .securityIn(Auth.credentials)
    .in(jsonBody[MoveToRequest])
    .errorOut(CommandError.output)
    .errorOutVariantPrepend[CommandError](
      oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
    )
    .out(jsonBody[MoveTicket])
    .tag("world")
    .summary("沿路径走到目标格")
    .description(AgentText.csrf +
      "你可在自己的操控模式下发起寻路，人类与 Agent 均可使用。目标须在半径 10 格的可见区域内、可行走、无人占据，并有不超过 40 步的四向可见路径。" +
      "每走一格消耗 0.5 MP，MP 不足也不会被拒绝，扣到 0 为止。服务器以每秒 4 格推进，arriveAt 是预计到达时刻。" +
      "新的 move-to 会取代旧路径，穿越会取消路径。")

  val repel = endpoint.post
    .in("api" / "v1" / "world" / "repel")
    .securityIn(Auth.credentials)
    .in(jsonBody[RepelRequest])
    .errorOut(CommandError.output)
    .out(jsonBody[AvatarView])
    .tag("world")
    .summary("驱赶附近由 Agent 托管的角色")
    .description("使用人类会话，在人类操控模式下驱赶可见范围内的 Agent。距离、MP、伤害与击退冷却见 world.info。" + AgentText.csrf)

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

  val endpoints: List[AnyEndpoint] = List(info, teleport, moveTo, repel, delegation)

  def serverEndpoints(auth: Auth, world: WorldApi, gateway: Gateway): List[ServerEndpoint[Any, IO]] = List(
    info.serverLogicSuccess[IO](_ => world.info),
    teleport.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => world.teleport(actor, request.target)),
    moveTo.serverSecurityLogic(auth.authenticate).serverLogic { actor => request =>
      world.moveTo(actor, request.target).flatTap(_.traverse_(_ => gateway.refreshMovementStatus(actor.account.id)))
    },
    repel.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => request => world.repel(actor, request.target)),
    delegation.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess { actor => request =>
      gateway.setDelegation(actor.account.id, request.delegation)
    }
  )
