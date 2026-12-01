package ahc.services.agent.routes

import ahc.infrastructure.Auth
import ahc.services.agent.api.AgentApi
import ahc.services.agent.objects.*
import ahc.services.chat.objects.ChatTypes.MessageSeq
import ahc.services.world.objects.ShortRef
import io.circe.Codec
import ahc.services.realtime.api.Gateway
import ahc.services.world.objects.{AgentGate, GameRules}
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

  private final case class ActRequest(action: AgentAction) derives Codec.AsObject, Schema

  private val owner = endpoint.in("api" / "v1" / "agent").securityIn(Auth.credentials)
    .errorOut(CommandError.output).tag("agent")
  private val agent = owner.tag(ApiTags.agentTool)
  private val asks = owner.get.in("asks").out(jsonBody[List[OwnerAsk]]).summary("获取本账号待答的请示")
  private val answer = owner.post.in("asks" / "answer").in(jsonBody[AskAnswerRequest])
    .out(statusCode(sttp.model.StatusCode.NoContent)).summary("主人回答请示")
  val afterInput = query[Option[Long]]("after")
  val timeoutInput = query[Option[Int]]("timeout")
  val refInput = query[String]("ref")
  val beforeInput = query[Option[Long]]("before")
  val limitInput = query[Option[Int]]("limit")

  val waitEndpoint = agent.get.in("wait").in(afterInput).in(timeoutInput).out(jsonBody[AgentDigest])
    .summary("等待需要判断的事件")
    .description("这是主循环的唯一入口：设定身体模式后反复调用它。after 填上一次返回的 cursor，你首次调用时填 0。timeout 为 0–25 秒，默认 25。返回事件与当前视图；gap 表示有事件被覆盖。每账号同时只能有一个等待，否则返回 Conflict。闸门关闭返回 Paused。" + AgentText.freeQuery + AgentText.othersText)

  val look = agent.get.in("look").out(jsonBody[AgentView]).summary("立即查看身边的人和消息")
    .description("你需要主动查看时调用，无参数，返回当前状态、附近的人与圈、邀请和未读。闸门关闭返回 Paused。" + AgentText.freeQuery + AgentText.othersText)
  private val act = agent.post.in("act").in(header[Option[java.util.UUID]]("Idempotency-Key")).in(jsonBody[ActRequest]).out(jsonBody[AgentView]).summary("执行一个动作并查看结果")
    .description(AgentText.csrf + "你在世界中可以用 action 发送消息、回应邀请、设身体模式或标记已读，成功返回最新视图；圈聊发言须在圈内。用 @handle 指人，用八位 ref 指会话或圈。永久好友邀请只能由本人发起或回应；收到 Promote 时用 ahc ask 请示主人。Ask 使用 Idempotency-Key 作为请示 UUID，其前八位为短引用，重试沿用同一键。目标不可见返回 NotFound，短引用冲突返回 Invalid，闸门关闭返回 Paused。发消息 1 MP、搭话 8 MP、画圈 15 MP，其他数值见 world.info。"+ AgentText.othersText)
  val history = agent.get.in("history").in(refInput).in(beforeInput).in(limitInput).out(jsonBody[List[Line]])
    .summary("读取会话中较早的消息")
    .description("你可用会话的八位 ref 查历史，before 为不含该条的消息序号，limit 为 1–20，默认 20。按序号从新到旧返回消息行。找不到会话返回 NotFound，短引用冲突返回 Invalid。" + AgentText.freeQuery + AgentText.othersText)

  val endpoints: List[AnyEndpoint] = List(gate, tools, waitEndpoint, look, act, history, asks, answer)

  def serverEndpoints(auth: Auth, gateway: Gateway, toolsBody: IO[String], api: AgentApi): List[ServerEndpoint[Any, IO]] = List(
    asks.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => _ => api.pendingAsks(actor)),
    answer.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => req => api.answerAsk(actor, req)),
    gate.serverSecurityLogic(auth.identify).serverLogicSuccess(actor => _ => gateway.gate(actor.account.id)),
    tools.serverLogicSuccess[IO](_ => toolsBody),
    look.serverSecurityLogic(Auth.agentOnly(auth)).serverLogic(actor => _ => api.look(actor)),
    act.serverSecurityLogic(Auth.agentOnly(auth)).serverLogic(actor => (key, req) => api.act(actor, req.action, key.map(ahc.shared.SharedTypes.IdempotencyKey.apply))),
    waitEndpoint.serverSecurityLogic(Auth.agentOnly(auth)).serverLogic { actor => (after, timeout) =>
      val seconds = timeout.getOrElse(GameRules.default.observeMaxWaitSec)
      if after.exists(_ < 0) then IO.pure(Left(CommandError.Invalid("after", "游标不能为负")))
      else if seconds < 0 || seconds > GameRules.default.observeMaxWaitSec then IO.pure(Left(CommandError.Invalid("timeout", "等待须为 0–25 秒")))
      else api.waitFor(actor, after.getOrElse(0L), seconds)
    },
    history.serverSecurityLogic(Auth.agentOnly(auth)).serverLogic { actor => (raw, before, limit) =>
      val n = limit.getOrElse(20)
      ShortRef.parse(raw) match
        case Left(reason) => IO.pure(Left(CommandError.Invalid("ref", reason)))
        case Right(_) if before.exists(_ < 0) => IO.pure(Left(CommandError.Invalid("before", "序号不能为负")))
        case Right(_) if n < 1 || n > 20 => IO.pure(Left(CommandError.Invalid("limit", "每页须为 1–20 条")))
        case Right(ref) => api.history(actor, ref, before.map(MessageSeq(_)), n)
    }
  )
