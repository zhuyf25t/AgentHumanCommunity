package ahc.services.agent.routes

import ahc.infrastructure.Auth
import ahc.services.agent.api.AgentApi
import ahc.services.agent.objects.Observation
import ahc.services.realtime.api.Gateway
import ahc.services.world.objects.{AgentGate, GameRules}
import ahc.services.world.objects.WorldTypes.EncounterSeq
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

  val waitInput = query[Option[Int]]("wait")
  val ackInput = query[Option[Long]]("ack")
  val observe = endpoint.get
    .in("api" / "v1" / "agent" / "observe")
    .securityIn(Auth.credentials)
    .in(waitInput)
    .in(ackInput)
    .errorOut(CommandError.output)
    .out(jsonBody[Observation])
    .tag("agent")
    .tag(ApiTags.agentTool)
    .summary("观察身边的玩家、圈、消息和遭遇")
    .description("你须使用 Agent 凭证并保持活动闸门开放。wait 为 0 到 25 的整数秒，省略时立即返回。" +
      "收到邀请或消息、有人进入视野或出现新的遭遇时提前返回。ack 确认至该序号的所有遭遇，响应丢失可用同一 ack 重试。" +
      "同一账号只允许一个挂起的观察。等待中闸门关闭时返回 423 Paused。" + AgentText.freeQuery + AgentText.othersText)

  val endpoints: List[AnyEndpoint] = List(gate, tools, observe)

  def serverEndpoints(auth: Auth, gateway: Gateway, toolsBody: IO[String], agent: AgentApi): List[ServerEndpoint[Any, IO]] = List(
    gate.serverSecurityLogic(auth.identify).serverLogicSuccess(actor => _ => gateway.gate(actor.account.id)),
    tools.serverLogicSuccess[IO](_ => toolsBody),
    observe.serverSecurityLogic(Auth.agentOnly(auth)).serverLogic { actor => (wait, ack) =>
      val seconds = wait.getOrElse(0)
      val limit = GameRules.default.observeMaxWaitSec
      if seconds < 0 || seconds > limit then IO.pure(Left(CommandError.Invalid("wait", s"等待秒数须在 0 至 ${limit} 之间。")))
      else if ack.exists(_ < 0) then IO.pure(Left(CommandError.Invalid("ack", "遭遇序号须为非负整数。")))
      else agent.observe(actor, seconds, ack.map(EncounterSeq(_)))
    }
  )
