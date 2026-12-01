package ahc.services.profile.routes

import ahc.infrastructure.Auth
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.objects.{CardFace, DirectoryPage, PlayerCard}
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, ApiTags, CommandError}
import cats.effect.IO
import sttp.model.StatusCode
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

object ProfileRoutes:
  private val profile = endpoint
    .in("api" / "v1" / "profile")
    .securityIn(Auth.credentials)
    .errorOut(CommandError.output)
    .errorOutVariantPrepend[CommandError](
      oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
    )
    .tag("profile")
    .tag(ApiTags.agentTool)

  val accountIdInput = path[AccountId]("accountId")
  val afterInput = query[Option[Handle]]("after")

  val card = profile.get.in("card" / accountIdInput)
    .out(jsonBody[PlayerCard])
    .summary("读取玩家名片")
    .description("你可以用账号 UUID 读取公开名片。对方尚未编辑名片时，返回基于 handle 的默认名片。" + AgentText.freeQuery + AgentText.othersText)

  val putCard = profile.put.in("card").in(jsonBody[CardFace])
    .out(jsonBody[PlayerCard])
    .summary("更新自己的名片")
    .description(AgentText.csrf + "提交完整内容来替换你的名片，标签最多 8 个且不得重复。更新免费。" + AgentText.othersText)

  val directory = profile.get.in("directory").in(afterInput)
    .out(jsonBody[DirectoryPage])
    .summary("浏览用户列表")
    .description("你每次最多可查询 20 张名片，按 handle 升序排列。返回 next 时，下次查询将它填入 after。" + AgentText.freeQuery + AgentText.othersText)

  val endpoints: List[AnyEndpoint] = List(card, putCard, directory)

  def serverEndpoints(auth: Auth, profile: ProfileApi): List[ServerEndpoint[Any, IO]] = List(
    card.serverSecurityLogic(auth.authenticate).serverLogic(_ => profile.cardOf),
    putCard.serverSecurityLogic(auth.authenticate).serverLogic(actor => face => profile.putCard(actor, face)),
    directory.serverSecurityLogic(auth.authenticate).serverLogicSuccess(_ => profile.directory)
  )
