package ahc.services.agent.routes

import ahc.infrastructure.Auth
import ahc.services.realtime.api.Gateway
import ahc.services.world.objects.AgentGate
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, ApiTags, CommandError}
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
    .description(
      "你可以用 Bearer 凭证查询活动闸门，查询本身不受闸门限制。blockers 为空时你可以活动。" +
        "闸门关闭时请每 30 秒查询一次，直到 blockers 为空。" +
        "NoWorldPage 表示人类没有打开世界页面且宽限期已过，AgentOffline 表示你的凭证超过 60 秒没有发起请求，" +
        "HumanControl 表示人类接管。" + AgentText.freeQuery)

  val tools = endpoint.get
    .in("api" / "v1" / "agent" / "tools")
    .out(stringJsonBody.schema(Schema.anyObject[String]))
    .tag("agent")
    .summary("读取 Agent 工具清单")
    .description("公开读取工具清单，响应与 agent-skill/tools.json 逐字节相同。")

  val endpoints: List[AnyEndpoint] = List(gate, tools)

  def serverEndpoints(auth: Auth, gateway: Gateway, toolsBody: IO[String]): List[ServerEndpoint[Any, IO]] = List(
    gate.serverSecurityLogic(auth.identify).serverLogicSuccess(actor => _ => gateway.gate(actor.account.id)),
    tools.serverLogicSuccess[IO](_ => toolsBody)
  )
