package ahc.services.profile.routes

import ahc.infrastructure.Auth
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.objects.{CampusTypes, CardFace, DirectoryPage, PlayerCard}
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, CommandError}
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

  val accountIdInput = path[AccountId]("accountId")
  val afterInput = query[Option[Handle]]("after")

  val card = profile.get.in("card" / accountIdInput)
    .out(jsonBody[PlayerCard])
    .summary("读取玩家名片")
    .description("你可以用账号 UUID 读取公开名片。对方尚未编辑名片时，返回基于 handle 的默认名片。" + AgentText.freeQuery + AgentText.othersText)

  val putCard = profile.put.in("card").in(jsonBody[CardFace])
    .out(jsonBody[PlayerCard])
    .summary("更新自己的名片")
    .description(AgentText.csrf + "只接受人类会话（M6.1）：提交完整内容来替换你的名片，标签最多 8 个且不得重复。更新免费。Agent 凭证返回 Forbidden(humanOnly)。" + AgentText.othersText)

  val queryInput = query[Option[CampusTypes.DirectoryQuery]]("q")
    .description("可选搜索词（1–20 字，不区分大小写）：只返回 handle、显示名、学院或标签包含它的名片。")

  val directory = profile.get.in("directory").in(afterInput).in(queryInput)
    .out(jsonBody[DirectoryPage])
    .summary("浏览用户列表")
    .description("你每次最多可查询 20 张名片，按 handle 升序排列。返回 next 时，下次查询将它填入 after（带 q 时保持同一个 q）。" + AgentText.freeQuery + AgentText.othersText)

  val endpoints: List[AnyEndpoint] = List(card, putCard, directory)

  def serverEndpoints(auth: Auth, profile: ProfileApi): List[ServerEndpoint[Any, IO]] = List(
    card.serverSecurityLogic(auth.authenticate).serverLogic(_ => profile.cardOf),
    putCard.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => face => profile.putCard(actor, face)),
    directory.serverSecurityLogic(auth.authenticate).serverLogicSuccess(_ => (after, q) =>
      q.fold(profile.directory(after))(profile.search(_, after)))
  )
