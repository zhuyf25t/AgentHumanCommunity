package ahc.services.profile.routes

import ahc.infrastructure.Auth
import ahc.services.identity.objects.IdentityTypes.{AccountId, Handle}
import ahc.services.profile.api.ProfileApi
import ahc.services.profile.objects.{CardFace, DirectoryPage, PlayerCard}
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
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
    .description("用账号 UUID 读取公开名片。尚未编辑名片的玩家会显示基于 handle 的默认名片。")

  val putCard = profile.put.in("card").in(jsonBody[CardFace])
    .out(jsonBody[PlayerCard])
    .summary("更新自己的名片")
    .description("提交完整的名片内容以替换当前凭证所属账号的名片。请携带 X-AHC-CSRF: 1，最多可设置 8 个不重复的标签。")

  val directory = profile.get.in("directory").in(afterInput)
    .out(jsonBody[DirectoryPage])
    .summary("浏览用户列表")
    .description("按 handle 升序返回最多 20 张名片。若响应含有 next，请将该值作为下一次请求的 after 参数。")

  val endpoints: List[AnyEndpoint] = List(card, putCard, directory)

  def serverEndpoints(auth: Auth, profile: ProfileApi): List[ServerEndpoint[Any, IO]] = List(
    card.serverSecurityLogic(auth.authenticate).serverLogic(_ => profile.cardOf),
    putCard.serverSecurityLogic(auth.authenticate).serverLogic(actor => face => profile.putCard(actor, face)),
    directory.serverSecurityLogic(auth.authenticate).serverLogicSuccess(_ => profile.directory)
  )
