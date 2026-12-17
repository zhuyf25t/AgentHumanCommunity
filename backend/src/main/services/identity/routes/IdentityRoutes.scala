package services.identity.routes

import services.identity.api.*
import services.identity.objects.*
import services.realtime.api.RealtimeRuntime
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import sttp.model.StatusCode
import sttp.model.headers.CookieValueWithMeta
import sttp.tapir.*

object IdentityRoutes:
  private def getMe: ApiRoute =
    ApiRoute.secured[Unit, Actor, GetMeMessage](
      endpoint.get.in("api" / "v1" / "identity" / "me")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Actor])
        .tag("identity").tag("agent-tool").summary("查询当前账号与操作来源")
        .description("查询当前账号与凭证来源。via 为 Agent 表示凭证已配对，暂停托管时仍可查询。"),
      Access.Actor(GatePolicy.AllowPaused), Execution.Read, web = true
    ) { (actor, _) =>
      GetMeMessage(actor)
    }

  private def register: ApiRoute =
    ApiRoute.public[RegisterRequest, SessionIssued, (CookieValueWithMeta, Actor), RegisterMessage](
      endpoint.post.in("api" / "v1" / "identity" / "register")
        .in(JsonConventions.jsonBody[RegisterRequest])
        .errorOut(HttpErrors.output)
        .out(setCookie(Auth.sessionCookie))
        .out(JsonConventions.jsonBody[Actor])
        .tag("identity").summary("注册账号并登录当前浏览器"),
      Execution.Write, web = true, ipLimit = true
    )(request => RegisterMessage(request), issued => Auth.issued(issued))

  private def login: ApiRoute =
    ApiRoute.public[LoginRequest, SessionIssued, (CookieValueWithMeta, Actor), LoginMessage](
      endpoint.post.in("api" / "v1" / "identity" / "login")
        .in(JsonConventions.jsonBody[LoginRequest])
        .errorOut(HttpErrors.output)
        .out(setCookie(Auth.sessionCookie))
        .out(JsonConventions.jsonBody[Actor])
        .tag("identity").summary("校验口令并签发独立会话"),
      Execution.Write, web = true, ipLimit = true
    )(request => LoginMessage(request), issued => Auth.issued(issued))

  private def logout: ApiRoute =
    ApiRoute.public[Option[SessionToken], Unit, CookieValueWithMeta, LogoutMessage](
      endpoint.post.in("api" / "v1" / "identity" / "logout")
        .in(Auth.logoutCookie)
        .errorOut(HttpErrors.output)
        .out(setCookie(Auth.sessionCookie))
        .out(statusCode(StatusCode.NoContent))
        .tag("identity").summary("结束这一次浏览器会话"),
      Execution.Write, web = true
    )(request => LogoutMessage(request)(using summon[RealtimeRuntime].disconnect), _ => Auth.cleared)

  private def issuePairingCode: ApiRoute =
    ApiRoute.secured[Unit, PairingCodeIssued, IssuePairingCodeMessage](
      endpoint.post.in("api" / "v1" / "identity" / "pairing-code")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[PairingCodeIssued])
        .tag("identity").summary("签发有效期三十分钟的配对码"),
      Access.Human, Execution.Write, web = true
    ) { (actor, _) =>
      IssuePairingCodeMessage(actor)
    }

  private def pairAgent: ApiRoute =
    ApiRoute.public[PairRequest, AgentCredential, AgentCredential, PairAgentMessage](
      endpoint.post.in("api" / "v1" / "identity" / "agent" / "pair")
        .in(JsonConventions.jsonBody[PairRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentCredential])
        .tag("identity").summary("一次性兑换并轮换 Agent 凭证"),
      Execution.Write, web = false, ipLimit = true
    )(request => PairAgentMessage(request), value => value)

  private def revokeAgent: ApiRoute =
    ApiRoute.secured[Unit, Unit, RevokeAgentMessage](
      endpoint.post.in("api" / "v1" / "identity" / "agent" / "revoke")
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("identity").summary("主人吊销当前 Agent 绑定"),
      Access.Human, Execution.Write, web = true
    ) { (actor, _) =>
      RevokeAgentMessage(actor)
    }

  private def getAgentLink: ApiRoute =
    ApiRoute.secured[Unit, AgentLink, GetAgentLinkMessage](
      endpoint.get.in("api" / "v1" / "identity" / "agent")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[AgentLink])
        .tag("identity").summary("查询自己的 Agent 是否已配对"),
      Access.Human, Execution.Read, web = true
    ) { (actor, _) =>
      GetAgentLinkMessage(actor)
    }

  val apiMessages: List[ApiRoute] = List(
    getMe, register, login, logout,
    issuePairingCode, pairAgent, revokeAgent, getAgentLink
  )
