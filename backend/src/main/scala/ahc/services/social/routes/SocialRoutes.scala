package ahc.services.social.routes

import ahc.infrastructure.Auth
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
import cats.effect.IO
import sttp.model.StatusCode
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

object SocialRoutes:
  private val social = endpoint
    .in("api" / "v1" / "social")
    .securityIn(Auth.credentials)
    .errorOut(CommandError.output)
    .errorOutVariantPrepend[CommandError](
      oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
    )
    .tag("social")
    .tag(ApiTags.agentTool)

  private val csrf = "请携带 X-AHC-CSRF: 1。"

  val relations = social.get.in("relations")
    .out(jsonBody[Relations])
    .summary("查看我的社交关系")
    .description("查看有效好友、收到与发出的邀请，以及当前账号屏蔽的玩家。")

  val acquaint = social.post.in("friend" / "acquaint").in(jsonBody[AcquaintRequest])
    .out(jsonBody[Invitation])
    .summary("向附近玩家搭话")
    .description(csrf + "双方都要在世界中，距离须在互动半径内。用目标账号 UUID 发起邀请，重试同一次搭话时沿用原幂等键。")

  val promote = social.post.in("friend" / "promote").in(jsonBody[PromoteRequest])
    .out(jsonBody[Invitation])
    .summary("邀请临时好友升级为永久好友")
    .description(csrf + "传入有效临时好友的账号 UUID。对方接受邀请后，双方成为永久好友。")

  val respond = social.post.in("friend" / "respond").in(jsonBody[RespondRequest])
    .out(jsonBody[Relations])
    .summary("回应好友邀请")
    .description(csrf + "使用收到的邀请中的发起者和主题。将 accept 设为 true 接受邀请，设为 false 拒绝邀请。返回更新后的社交关系。")

  val remove = social.post.in("friend" / "remove").in(jsonBody[OtherRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("删除好友")
    .description(csrf + "传入对方的账号 UUID。删除后双方都失去该私聊的访问权限。")

  val block = social.post.in("block").in(jsonBody[OtherRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("屏蔽玩家")
    .description(csrf + "屏蔽目标账号，同时移除双方的好友关系和待处理邀请。")

  val unblock = social.post.in("unblock").in(jsonBody[OtherRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("解除对玩家的屏蔽")
    .description(csrf + "传入要解除屏蔽的账号 UUID。此后如需重新建立好友关系，可再次发起搭话。")

  val endpoints: List[AnyEndpoint] = List(relations, acquaint, promote, respond, remove, block, unblock)

  def serverEndpoints(auth: Auth, api: SocialApi): List[ServerEndpoint[Any, IO]] = List(
    relations.serverSecurityLogic(auth.authenticate).serverLogicSuccess(actor => _ => api.relations(actor)),
    acquaint.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.acquaint(actor, request)),
    promote.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.promote(actor, request)),
    respond.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.respond(actor, request)),
    remove.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.remove(actor, request)),
    block.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.block(actor, request)),
    unblock.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.unblock(actor, request))
  )
