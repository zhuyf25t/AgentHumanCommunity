package services.agent.routes

import services.agent.api.*
import services.agent.objects.*
import services.chat.objects.{ConversationId, MessageSeq}
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import services.world.objects.AgentGate
import sttp.model.StatusCode
import sttp.tapir.*

object AgentRoutes:
  private def getGate: ApiRoute =
    ApiRoute.secured[Unit, AgentGate, GetGateMessage](
      endpoint.get.in("api" / "v1" / "agent" / "gate")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentGate])
        .tag("agent").tag("agent-tool").summary("查看托管被暂停的原因")
        .description("查询当前账号的操控状态与托管阻断原因。托管暂停时每 30 秒查询一次。"),
      Access.Actor(GatePolicy.AllowPaused), Execution.Write, web = true
    ) { (actor, _) =>
      GetGateMessage(actor.account.id)
    }

  private def getTools: ApiRoute =
    ApiRoute.publicLive[Unit, String, String, GetToolsMessage](
      endpoint.get.in("api" / "v1" / "agent" / "tools")
        .errorOut(HttpErrors.output)
        .out(stringJsonBody.schema(Schema.anyObject[String]))
        .tag("agent").summary("公开读取 Agent 工具清单"),
      web = false
    )(_ => GetToolsMessage(), value => value)

  private def waitForAgent: ApiRoute =
    ApiRoute.wait[(Option[Long], Option[EventEpoch], Option[Int])](
      endpoint.get.in("api" / "v1" / "agent" / "wait")
        .in(query[Option[Long]]("after").validateOption(Validator.min(0L).and(Validator.max(JsonConventions.maxSafeInteger))))
        .in(query[Option[EventEpoch]]("epoch"))
        .in(query[Option[Int]]("timeout").validateOption(Validator.min(0)))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentDigest])
        .tag("agent").tag("agent-tool").summary("等到有判断价值的事件再返回视图")
        .description("等待当前账号的事件，返回摘要和最新视图。首次从 0 开始，继续等待时使用上次的代次与游标。")
    ) { (actor, request) =>
      WaitMessage(actor, request._1.getOrElse(0L), request._2, request._3)
    }

  private def look: ApiRoute =
    ApiRoute.secured[Unit, AgentView, LookMessage](
      endpoint.get.in("api" / "v1" / "agent" / "look")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentView])
        .tag("agent").tag("agent-tool").summary("把周围、邀请和未读压缩成一次观察")
        .description("读取自己的当前位置和可见的附近玩家、邀请、门、圈与未读消息。"),
      Access.Agent(GatePolicy.RequireOpen), Execution.Read, web = false
    ) { (actor, _) =>
      LookMessage(actor)
    }

  private def act: ApiRoute =
    ApiRoute.securedLive[(ActRequest, Option[IdempotencyKey]), AgentView, ActMessage](
      endpoint.post.in("api" / "v1" / "agent" / "act")
        .in(JsonConventions.jsonBody[ActRequest])
        .in(header[Option[IdempotencyKey]]("Idempotency-Key"))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentView])
        .tag("agent").tag("agent-tool").summary("执行一个动作并交还观察结果")
        .description("执行一项获准的动作并返回最新视图。使用 Body 时提交观察到的世界版本。"),
      Access.Agent(GatePolicy.RequireOpen), web = false
    ) { (actor, request) =>
      ActMessage(actor, request._1.action, request._2)
    }

  private def getAgentHistory: ApiRoute =
    ApiRoute.secured[(ConversationId, Option[MessageSeq], Option[Int]), List[Line], GetAgentHistoryMessage](
      endpoint.get.in("api" / "v1" / "agent" / "history")
        .in(query[ConversationId]("conversation"))
        .in(query[Option[MessageSeq]]("before"))
        .in(query[Option[Int]]("limit").validateOption(Validator.min(1).and(Validator.max(Line.historyLimit))))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.boundedListBody[Line](Line.historyLimit))
        .tag("agent").tag("agent-tool").summary("按完整会话编号翻阅历史")
        .description("按消息序号倒序读取可见历史，跳过 before 指定的消息。默认返回最近 20 条。"),
      Access.Agent(GatePolicy.RequireOpen), Execution.Read, web = false
    ) { (actor, request) =>
      GetAgentHistoryMessage(actor, request._1, request._2, request._3.getOrElse(Line.historyLimit))
    }

  private def getAsks: ApiRoute =
    ApiRoute.securedLive[Unit, List[OwnerAsk], GetAsksMessage](
      endpoint.get.in("api" / "v1" / "agent" / "asks")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.boundedListBody[OwnerAsk](OwnerAsk.pendingLimit))
        .tag("agent").summary("查看本人尚未回答的请示"),
      Access.Human, web = true
    ) { (actor, _) =>
      GetAsksMessage(actor)
    }

  private def answerAsk: ApiRoute =
    ApiRoute.securedLive[AskAnswerRequest, Unit, AnswerAskMessage](
      endpoint.post.in("api" / "v1" / "agent" / "asks" / "answer")
        .in(JsonConventions.jsonBody[AskAnswerRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("agent").summary("将主人的一次选择交给 Agent"),
      Access.Human, web = true
    ) { (actor, request) =>
      AnswerAskMessage(actor, request.ask, request.choice)
    }

  private def getSettings: ApiRoute =
    ApiRoute.secured[Unit, StoredAgentSettings, GetSettingsMessage](
      endpoint.get.in("api" / "v1" / "agent" / "settings")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[StoredAgentSettings])
        .tag("agent").tag("agent-tool").summary("读取主人填写的 Agent 权利设置")
        .description("读取主人设定的接待和社交偏好。暂停托管时仍可读取。"),
      Access.Actor(GatePolicy.AllowPaused), Execution.Read, web = true
    ) { (actor, _) =>
      GetSettingsMessage(actor.account.id)
    }

  private def putSettings: ApiRoute =
    ApiRoute.secured[AgentSettings, StoredAgentSettings, PutSettingsMessage](
      endpoint.put.in("api" / "v1" / "agent" / "settings")
        .in(JsonConventions.jsonBody[AgentSettings])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[StoredAgentSettings])
        .tag("agent").summary("整份保存主人授予的 Agent 权利"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      PutSettingsMessage(actor, request)
    }

  private def proposeCard: ApiRoute =
    ApiRoute.secured[CardProposalRequest, CardProposal, ProposeCardMessage](
      endpoint.post.in("api" / "v1" / "agent" / "proposal")
        .in(JsonConventions.jsonBody[CardProposalRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[CardProposal])
        .tag("agent").tag("agent-tool").summary("提交供主人审核的名片局部建议")
        .description("提交名片修改建议和简短说明，由主人审批后生效。只提供有变动的字段及其原值和新值。"),
      Access.Actor(GatePolicy.AllowPaused), Execution.Write, web = true
    ) { (actor, request) =>
      ProposeCardMessage(actor, request.patch, request.note)
    }

  private def getProposals: ApiRoute =
    ApiRoute.secured[Unit, List[CardProposal], GetProposalsMessage](
      endpoint.get.in("api" / "v1" / "agent" / "proposals")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[List[CardProposal]])
        .tag("agent").summary("列出本人待审的名片建议"),
      Access.Human, Execution.Read, web = true
    ) { (actor, _) =>
      GetProposalsMessage(actor)
    }

  private def decideProposal: ApiRoute =
    ApiRoute.secured[CardProposalDecision, Unit, DecideProposalMessage](
      endpoint.post.in("api" / "v1" / "agent" / "proposals" / "decide")
        .in(JsonConventions.jsonBody[CardProposalDecision])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("agent").summary("一次事务内决定建议并按需更新名片"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      DecideProposalMessage(actor, request.id, request.accept)
    }

  val apiMessages: List[ApiRoute] = List(
    getGate, getTools, waitForAgent, look,
    act, getAgentHistory, getAsks, answerAsk,
    getSettings, putSettings, proposeCard, getProposals,
    decideProposal
  )
