package services.profile.routes

import services.identity.objects.{AccountId, Handle}
import services.profile.api.*
import services.profile.objects.*
import services.system.objects.*
import services.system.objects.JsonConventions.given
import services.system.routes.*
import sttp.tapir.*

object ProfileRoutes:
  private def getCard: ApiRoute =
    ApiRoute.secured[AccountId, PlayerCard, GetCardMessage](
      endpoint.get.in("api" / "v1" / "profile" / "card" / path[AccountId]("accountId"))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[PlayerCard])
        .tag("profile").summary("读取指定账号的公开名片"),
      Access.Actor(GatePolicy.RequireOpen), Execution.Read, web = true
    ) { (_, request) =>
      GetCardMessage(request)
    }

  private def getOwnCard: ApiRoute =
    ApiRoute.secured[Unit, PlayerCard, GetOwnCardMessage](
      endpoint.get.in("api" / "v1" / "profile" / "self-card")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[PlayerCard])
        .tag("profile").summary("读取绑定者本人的公开名片"),
      Access.Agent(GatePolicy.AllowPaused), Execution.Read, web = false
    ) { (actor, _) =>
      GetOwnCardMessage(actor.account.id)
    }

  private def putCard: ApiRoute =
    ApiRoute.secured[FieldChange[CardFace], PlayerCard, PutCardMessage](
      endpoint.put.in("api" / "v1" / "profile" / "card")
        .in(JsonConventions.jsonBody[FieldChange[CardFace]])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[PlayerCard])
        .tag("profile").summary("本人保存完整名片，拒绝过期原件"),
      Access.Human, Execution.Write, web = true
    ) { (actor, request) =>
      PutCardMessage(actor, request)
    }

  private def browseDirectory: ApiRoute =
    ApiRoute.secured[(Option[Handle], Option[DirectorySearchTerm]), DirectoryPage, BrowseDirectoryMessage](
      endpoint.get.in("api" / "v1" / "profile" / "directory")
        .in(query[Option[Handle]]("after"))
        .in(query[Option[DirectorySearchTerm]]("q"))
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[DirectoryPage])
        .tag("profile").summary("按用户名翻页或搜索校园名片"),
      Access.Human, Execution.Read, web = true
    ) { (_, request) =>
      BrowseDirectoryMessage(request._1, request._2)
    }

  private def listSkins: ApiRoute =
    ApiRoute.secured[Unit, List[Skin], ListSkinsMessage](
      endpoint.get.in("api" / "v1" / "profile" / "skins")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[List[Skin]])
        .tag("profile").tag("agent-tool").summary("查询本账号可选的皮肤与系列")
        .description("主人和已配对 Agent 查询同一账号的可选皮肤。不同账号持有的受限款可以不同。"),
      Access.Actor(GatePolicy.AllowPaused), Execution.Read, web = true
    ) { (actor, _) =>
      ListSkinsMessage(actor.account.id)
    }

  private def changeSkin: ApiRoute =
    ApiRoute.secured[ChangeSkinRequest, PlayerCard, ChangeSkinMessage](
      endpoint.put.in("api" / "v1" / "profile" / "card" / "skin")
        .in(JsonConventions.jsonBody[ChangeSkinRequest])
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[PlayerCard])
        .tag("profile").tag("agent-tool").summary("只更换自己当前穿着的皮肤")
        .description("只改皮肤的权限和整卡编辑分开。主人可以自主换肤，Agent 必须在有效托管中，位置不限。"),
      Access.Actor(GatePolicy.RequireOpen), Execution.Write, web = true
    ) { (actor, request) =>
      ChangeSkinMessage(actor, request)
    }

  val apiMessages: List[ApiRoute] = List(
    getCard, getOwnCard, putCard, browseDirectory,
    listSkins, changeSkin
  )
