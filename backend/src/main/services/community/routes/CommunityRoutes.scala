package services.community.routes

import services.community.api.*
import services.community.objects.*
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import sttp.model.StatusCode
import sttp.tapir.*

object CommunityRoutes:
  private def getCommunityInfo: ApiRoute =
    ApiRoute.publicLive[Unit, CommunityInfo, CommunityInfo, GetCommunityInfoMessage](
      endpoint.get.in("api" / "v1" / "community" / "info")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[CommunityInfo])
        .tag("community").summary("公开注册是否需要邀请码"),
      web = true
    )(_ => GetCommunityInfoMessage(), value => value)

  private def getGlobalChat: ApiRoute =
    ApiRoute.secured[(Option[Long], Option[GlobalEpoch]), GlobalChatPage, GetGlobalChatMessage](
      endpoint.get.in("api" / "v1" / "community" / "chat")
        .in(query[Option[Long]]("after").validateOption(Validator.min(0L).and(Validator.max(JsonConventions.maxSafeInteger))))
        .in(query[Option[GlobalEpoch]]("epoch"))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[GlobalChatPage])
        .tag("community").summary("拉取全服消息，同步我的发言资格"),
      Access.Human, Execution.Read, web = true
    ) { (actor, request) =>
      GetGlobalChatMessage(actor.account.id, request._1, request._2)
    }

  private def sayGlobal: ApiRoute =
    ApiRoute.securedLive[GlobalSay, GlobalLine, SayGlobalMessage](
      endpoint.post.in("api" / "v1" / "community" / "chat")
        .in(JsonConventions.jsonBody[GlobalSay])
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
        .tag("community").summary("统计本人所在场景的地图人群"),
      Access.Human, Execution.Read, web = true
    ) { (actor, _) =>
      GetCrowdsMessage(actor.account.id)
    }

  private def setVisibility: ApiRoute =
    ApiRoute.secured[Visibility, Visibility, SetVisibilityMessage](
      endpoint.put.in("api" / "v1" / "community" / "visibility")
        .in(JsonConventions.jsonBody[Visibility])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[Visibility])
        .tag("community").summary("设置本人是否参与人群统计"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      SetVisibilityMessage(actor.account.id, request.invisible)
    }

  val apiMessages: List[ApiRoute] = List(
    getCommunityInfo, getGlobalChat, sayGlobal, report,
    getCrowds, setVisibility
  )
