package ahc.services.agent.routes

import ahc.infrastructure.Auth
import ahc.services.realtime.api.Gateway
import ahc.services.world.objects.AgentGate
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
import cats.effect.IO
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

object AgentRoutes:
  val gate = endpoint.get
    .in("api" / "v1" / "agent" / "gate")
    .securityIn(Auth.credentials)
    .errorOut(CommandError.output)
    .out(jsonBody[AgentGate])
    .tag("agent")
    .tag(ApiTags.agentTool)
    .summary("查询 Agent 活动闸门")
    .description("不经过闸门；`blockers` 为空表示可以活动。闸门关闭时请每 30 秒查询一次，直到 `blockers` 为空。三个原因：`NoWorldPage`（人类没有打开世界页面且宽限期已过）、`AgentOffline`（你超过 60 秒没有请求）、`HumanControl`（人类接管）。")

  val endpoints: List[AnyEndpoint] = List(gate)

  def serverEndpoints(auth: Auth, gateway: Gateway): List[ServerEndpoint[Any, IO]] = List(
    gate.serverSecurityLogic(auth.identify).serverLogicSuccess(actor => _ => gateway.gate(actor.account.id))
  )
