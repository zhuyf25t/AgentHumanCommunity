package services.world.routes

import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import services.world.api.*
import services.world.objects.*
import sttp.tapir.*

object WorldRoutes:
  private def getWorldInfo: ApiRoute =
    ApiRoute.publicLive[Unit, WorldInfo, WorldInfo, GetWorldInfoMessage](
      endpoint.get.in("api" / "v1" / "world" / "info")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[WorldInfo])
        .tag("world").tag("agent-tool").summary("查询公开场景元数据和规则")
        .description("查询校园公开版本、场景信息和活动规则。无需登录，不消耗 MP。"),
      web = true
    )(_ => GetWorldInfoMessage(), value => value)

  private def getAtlas: ApiRoute =
    ApiRoute.secured[Unit, AtlasSnapshot, GetAtlasMessage](
      endpoint.get.in("api" / "v1" / "world" / "atlas")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AtlasSnapshot])
        .tag("world").tag("agent-tool").summary("只在总图查询各区占用")
        .description("在总图查看各区名称、开放状态、在线人数和容量。读取后再选择片区。"),
      Access.Actor(GatePolicy.RequireOpen), Execution.Write, web = true
    ) { (actor, _) =>
      GetAtlasMessage(actor)
    }

  private def enterWorld: ApiRoute =
    ApiRoute.spatial[EnterWorldRequest, AgentGate, EnterWorldMessage](
      endpoint.post.in("api" / "v1" / "world" / "enter")
        .in(JsonConventions.jsonBody[EnterWorldRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentGate])
        .tag("world").tag("agent-tool").summary("从总图付费进入一个片区")
        .description("从总图进入指定片区，消耗规则规定的 MP。请提供最新世界版本，成功后重新观察当前位置。"),
      Access.Actor(GatePolicy.RequireOpen)
    ) { (actor, request, pilot) =>
      Right(EnterWorldMessage(actor, request, pilot))
    }

  private def usePortal: ApiRoute =
    ApiRoute.spatial[UsePortalRequest, SelfStatus, UsePortalMessage](
      endpoint.post.in("api" / "v1" / "world" / "portal")
        .in(JsonConventions.jsonBody[UsePortalRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[SelfStatus])
        .tag("world").tag("agent-tool").summary("同区相邻过门")
        .description("提交当前世界版本与入口格，在同一区内使用相邻的门。目标场景和落脚格由服务器确定。"),
      Access.Actor(GatePolicy.RequireOpen)
    ) { (actor, request, pilot) =>
      Right(UsePortalMessage(actor, request, pilot))
    }

  private def leaveWorld: ApiRoute =
    ApiRoute.spatial[LeaveWorldRequest, AgentGate, LeaveWorldMessage](
      endpoint.post.in("api" / "v1" / "world" / "leave")
        .in(JsonConventions.jsonBody[LeaveWorldRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentGate])
        .tag("world").tag("agent-tool").summary("回到校园总图并释放席位")
        .description("提交当前世界版本，离开片区并回到总图。离开后停止移动。"),
      Access.Actor(GatePolicy.RequireOpen)
    ) { (actor, request, pilot) =>
      Right(LeaveWorldMessage(actor, request, pilot))
    }

  private def teleport: ApiRoute =
    ApiRoute.spatial[TeleportRequest, SelfStatus, TeleportMessage](
      endpoint.post.in("api" / "v1" / "world" / "teleport")
        .in(JsonConventions.jsonBody[TeleportRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[SelfStatus])
        .tag("world").summary("穿越至本场景的可走格"),
      Access.Human
    ) { (actor, request, lease) =>
      lease.toRight(CommandError.Forbidden(ForbiddenReason.Pilot)).map { pilot =>
        TeleportMessage(actor, request.expected, request.target, pilot)
      }
    }

  private def moveTo: ApiRoute =
    ApiRoute.spatial[MoveToRequest, MoveTicket, MoveToMessage](
      endpoint.post.in("api" / "v1" / "world" / "move-to")
        .in(JsonConventions.jsonBody[MoveToRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[MoveTicket])
        .tag("world").summary("向当前视野内的格子寻路"),
      Access.Human
    ) { (actor, request, lease) =>
      lease.toRight(CommandError.Forbidden(ForbiddenReason.Pilot)).map { pilot =>
        MoveToMessage(actor, request.expected, request.target, pilot)
      }
    }

  private def repel: ApiRoute =
    ApiRoute.spatial[RepelRequest, RepelResult, RepelMessage](
      endpoint.post.in("api" / "v1" / "world" / "repel")
        .in(JsonConventions.jsonBody[RepelRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[RepelResult])
        .tag("world").summary("驱赶视线内的托管角色"),
      Access.Human
    ) { (actor, request, lease) =>
      lease.toRight(CommandError.Forbidden(ForbiddenReason.Pilot)).map { pilot =>
        RepelMessage(actor, request.expected, request.target, pilot)
      }
    }

  private def setDelegation: ApiRoute =
    ApiRoute.secured[DelegationRequest, AgentGate, SetDelegationMessage](
      endpoint.post.in("api" / "v1" / "world" / "delegation")
        .in(JsonConventions.jsonBody[DelegationRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentGate])
        .tag("world").summary("由主人交出或收回控制权"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      SetDelegationMessage(actor, request)
    }

  val apiMessages: List[ApiRoute] = List(
    getWorldInfo, getAtlas, enterWorld, usePortal,
    leaveWorld, teleport, moveTo, repel,
    setDelegation
  )
