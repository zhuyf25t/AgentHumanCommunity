package services.community.routes

import services.community.api.*
import services.community.objects.*
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import sttp.model.StatusCode
import sttp.tapir.*

object CommunityRoutes:
  private def getGlobalChat: ApiRoute =
    ApiRoute.secured[Option[GlobalLineId], GlobalChatPage, GetGlobalChatMessage](
      endpoint.get.in("api" / "v1" / "community" / "chat")
        .in(query[Option[GlobalLineId]]("after"))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[GlobalChatPage])
        .tag("community").summary("拉取全服消息，同步我的发言资格"),
      Access.Human, Execution.Read, web = true
    ) { (actor, request) =>
      GetGlobalChatMessage(actor.account.id, request)
    }

  private def sayGlobal: ApiRoute =
    ApiRoute.securedLive[GlobalTextByJSON, GlobalLine, SayGlobalMessage](
      endpoint.post.in("api" / "v1" / "community" / "chat")
        .in(JsonConventions.jsonBody[GlobalTextByJSON])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[GlobalLine])
        .tag("community").summary("真人向全服发一条消息"),
      Access.Human, web = true
    ) { (actor, request) =>
      SayGlobalMessage(actor, request.text)
    }

  private def report: ApiRoute =
    ApiRoute.secured[ReportRequest, Unit, ReportMessage](
      endpoint.post.in("api" / "v1" / "community" / "report")
        .in(JsonConventions.jsonBody[ReportRequest])
        .errorOut(HttpErrors.output)
        .out(statusCode(StatusCode.NoContent))
        .tag("community").summary("举报一名玩家或一条仍在窗口内的全服消息"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      ReportMessage(actor.account.id, request.target, request.reason)
    }

  private def getCrowds: ApiRoute =
    ApiRoute.secured[Unit, CrowdMap, GetCrowdsMessage](
      endpoint.get.in("api" / "v1" / "community" / "crowds")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[CrowdMap])
        .tag("community").summary("统计本人所在场景的其他玩家"),
      Access.Human, Execution.Read, web = true
    ) { (actor, _) =>
      GetCrowdsMessage(actor.account.id)
    }

  val apiMessages: List[ApiRoute] = List(
    getGlobalChat, sayGlobal, report,
    getCrowds
  )
