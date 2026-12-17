package services.system.routes

import services.system.api.*
import services.system.objects.*
import services.system.objects.JsonConventions.given
import sttp.tapir.*

object SystemRoutes:
  private def getLanInfo: ApiRoute =
    ApiRoute.publicLive[Unit, LanInfo, LanInfo, GetLanInfoMessage](
      endpoint.get.in("api" / "v1" / "lan" / "info")
        .errorOut(HttpErrors.output)
        .out(JsonConventions.jsonBody[LanInfo])
        .tag("system").summary("取得可分享的试玩地址"),
      web = true
    )(_ => GetLanInfoMessage(), value => value)

  val apiMessages: List[ApiRoute] = List(
    getLanInfo
  )
