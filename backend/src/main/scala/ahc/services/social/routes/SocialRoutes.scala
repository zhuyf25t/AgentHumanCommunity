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
    .description(csrf + "双方都要在世界中，距离须在互动半径内。用目标账号 UUID 发起邀请，重试同一次搭话时沿用原幂等键。新邀请消耗 8 MP，幂等重放免费。")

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

  val createCircle = social.post.in("circle" / "create").in(jsonBody[CircleCreateRequest])
    .out(jsonBody[Circle])
    .summary("在脚下画圈")
    .description(csrf + "须在世界中。新画一个圈消耗 15 MP，圆心是你脚下的格子。重试同一次画圈时沿用原幂等键，返回原圈且免费。")

  val respondCircle = social.post.in("circle" / "respond").in(jsonBody[CircleRespondRequest])
    .out(jsonBody[Circle])
    .summary("回应圈邀请")
    .description(csrf + "用邀请中的圈 ID 回应。accept 为 true 时加入圈，为 false 时拒绝。回应免费，在圈外也可接受；圈聊发言须人在圈内。")

  val joinCircle = social.post.in("circle" / "join").in(jsonBody[CircleRequest])
    .out(jsonBody[Circle])
    .summary("加入开放的黄圈")
    .description(csrf + "圈须已凝固且设为开放。你须在世界中，并走进圈的半径内才能加入。加入免费。")

  val leaveCircle = social.post.in("circle" / "leave").in(jsonBody[CircleRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("退出圈")
    .description(csrf + "成员可在任何位置退出，免费。退出后失去圈聊和历史记录的访问权限。")

  val renameCircle = social.post.in("circle" / "rename").in(jsonBody[CircleRenameRequest])
    .out(jsonBody[Circle])
    .summary("修改圈名")
    .description(csrf + "创建者可在任何位置为尚未消散的圈改名。名称为 1 至 24 字，改名免费。")

  val setOpenness = social.post.in("circle" / "openness").in(jsonBody[CircleOpennessRequest])
    .out(jsonBody[Circle])
    .summary("设置黄圈的开放状态")
    .description(csrf + "圈凝固后，创建者可在任何位置设置开放状态，操作免费。开放后其他玩家可以在圈内主动加入。")

  val nearbyCircles = social.get.in("circle" / "nearby")
    .out(jsonBody[List[Circle]])
    .summary("查看附近的圈")
    .description("须在世界中。返回视野内尚未消散的圈，按距离由近到远排列。可在圈外查看，查询免费。")

  val endpoints: List[AnyEndpoint] = List(
    relations, acquaint, promote, respond, remove, block, unblock,
    createCircle, respondCircle, joinCircle, leaveCircle, renameCircle, setOpenness, nearbyCircles
  )

  def serverEndpoints(auth: Auth, api: SocialApi): List[ServerEndpoint[Any, IO]] = List(
    relations.serverSecurityLogic(auth.authenticate).serverLogicSuccess(actor => _ => api.relations(actor)),
    acquaint.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.acquaint(actor, request)),
    promote.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.promote(actor, request)),
    respond.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.respond(actor, request)),
    remove.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.remove(actor, request)),
    block.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.block(actor, request)),
    unblock.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.unblock(actor, request)),
    createCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.createCircle(actor, request)),
    respondCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.respondCircle(actor, request)),
    joinCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.joinCircle(actor, request)),
    leaveCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.leaveCircle(actor, request)),
    renameCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.renameCircle(actor, request)),
    setOpenness.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.setOpenness(actor, request)),
    nearbyCircles.serverSecurityLogic(auth.authenticate).serverLogic(actor => _ => api.nearbyCircles(actor))
  )
