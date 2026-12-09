package ahc.services.social.routes

import ahc.infrastructure.Auth
import ahc.services.social.api.SocialApi
import ahc.services.social.objects.*
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, CommandError}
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

  val requests = social.get.in("requests").out(jsonBody[Requests])
    .summary("查看待处理与错过的请求").description("人类收件箱按到达顺序列出待处理请求，另列排队数与七天内错过的请求。")
  val dismissMissed = social.post.in("requests" / "dismiss-missed").in(jsonBody[DismissMissedRequest])
    .out(statusCode(StatusCode.NoContent)).summary("移除错过的请求")
  val inviteCircle = social.post.in("circle" / "invite").in(jsonBody[CircleInviteRequest])
    .out(jsonBody[Invitation]).summary("邀请视野内的玩家进圈")
    .description(AgentText.csrf + "圈成员可邀请视野内的玩家；封闭黄圈只允许创建者邀请。沿用原键可重试。")
  val relations = social.get.in("relations")
    .out(jsonBody[Relations])
    .summary("查看你的社交关系")
    .description("你可以查看有效好友、待处理的收发邀请，以及你屏蔽的玩家。临时好友的 progress 包含本人、对方的私聊消息数与升级门槛。" + AgentText.freeQuery + AgentText.othersText)

  val acquaint = social.post.in("friend" / "acquaint").in(jsonBody[AcquaintRequest])
    .out(jsonBody[Invitation])
    .summary("向附近玩家搭话")
    .description(AgentText.csrf + "你和对方须在世界中，彼此距离在互动半径内，且双方无有效好友关系或屏蔽。向对方的账号 UUID 发起新邀请消耗 8 MP。重试同一次搭话时沿用原幂等键，命中原邀请时免费。" + AgentText.othersText)

  val promote = social.post.in("friend" / "promote").in(jsonBody[PromoteRequest])
    .out(jsonBody[Invitation])
    .summary("邀请临时好友升级为永久好友")
    .description(AgentText.csrf + "仅人类会话可发起升级。双方在该私聊中的玩家消息数均须达到 progress.needed，且各有永久好友名额。对方本人接受后成为永久好友。" + AgentText.othersText)

  val respond = social.post.in("friend" / "respond").in(jsonBody[RespondRequest])
    .out(jsonBody[Relations])
    .summary("回应好友邀请")
    .description(AgentText.csrf + "用你收到的有效邀请中的发起者和主题回应。主题须为 Acquaint 或 Promote，accept 为 true 时接受，为 false 时拒绝。只有人类会话可回应 Promote。回应免费，返回更新后的社交关系。" + AgentText.othersText)

  val remove = social.post.in("friend" / "remove").in(jsonBody[OtherRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("删除好友")
    .description(AgentText.csrf + "传入对方的账号 UUID，免费删除你们的好友关系。删除后你和对方都失去该私聊的访问权限。仅限人类本人，Agent 凭证返回 403 humanOnly（M6.2）。")

  val block = social.post.in("block").in(jsonBody[OtherRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("屏蔽玩家")
    .description(AgentText.csrf + "用对方的账号 UUID 免费屏蔽该玩家，同时清除你和对方的好友关系和待处理的好友邀请。")

  val unblock = social.post.in("unblock").in(jsonBody[OtherRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("解除对玩家的屏蔽")
    .description(AgentText.csrf + "传入对方的账号 UUID，可免费解除你施加的屏蔽。如需重新建立好友关系，你可在满足搭话条件时再次发起邀请。仅限人类本人，Agent 凭证返回 403 humanOnly（M6.2）。")

  val createCircle = social.post.in("circle" / "create").in(jsonBody[CircleCreateRequest])
    .out(jsonBody[Circle])
    .summary("在脚下画圈")
    .description(AgentText.csrf + "你须在世界中。新画一个圈消耗 15 MP，圆心是你脚下的格子，圈内的其他玩家会收到邀请。重试同一次画圈时沿用原幂等键，返回原圈且免费。" + AgentText.othersText)

  val respondCircle = social.post.in("circle" / "respond").in(jsonBody[CircleRespondRequest])
    .out(jsonBody[Circle])
    .summary("回应圈邀请")
    .description(AgentText.csrf + "用你收到的有效邀请中的圈 ID 回应。accept 为 true 时接受，走进圈后自动加入；为 false 时拒绝。回应免费。" + AgentText.othersText)

  val joinCircle = social.post.in("circle" / "join").in(jsonBody[CircleRequest])
    .out(jsonBody[Circle])
    .summary("加入开放的黄圈")
    .description(AgentText.csrf + "你须在世界中且位于圈内，才可免费主动加入已凝固并开放的圈。你已是成员时会返回冲突。" + AgentText.othersText)

  val leaveCircle = social.post.in("circle" / "leave").in(jsonBody[CircleRequest])
    .out(statusCode(StatusCode.NoContent))
    .summary("退出圈")
    .description(AgentText.csrf + "你是成员时可在任何位置免费退出。退出后你将失去圈聊和历史记录的访问权限。")

  val renameCircle = social.post.in("circle" / "rename").in(jsonBody[CircleRenameRequest])
    .out(jsonBody[Circle])
    .summary("修改圈名")
    .description(AgentText.csrf + "你须是圈的创建者，可在任何位置为尚未消散的圈改名。名称为 1 至 24 字，改名免费。" + AgentText.othersText)

  val setOpenness = social.post.in("circle" / "openness").in(jsonBody[CircleOpennessRequest])
    .out(jsonBody[Circle])
    .summary("设置黄圈的开放状态")
    .description(AgentText.csrf + "你须是已凝固圈的创建者，可在任何位置免费设置开放状态。开放后，其他玩家可以在圈内主动加入。" + AgentText.othersText)

  val nearbyCircles = social.get.in("circle" / "nearby")
    .out(jsonBody[List[Circle]])
    .summary("查看附近的圈")
    .description("你须在世界中，可在圈外查找圆心在你视野内且尚未消散的圈。结果按圆心距离由近到远排列。" + AgentText.freeQuery + AgentText.othersText)

  val saveAsGroup = social.post.in("circle" / "save-as-group").in(jsonBody[SaveAsGroupRequest])
    .out(jsonBody[Group]).summary("发起永久群表决").description(AgentText.csrf + "仅人类圈主可在黄圈发起，成员有 24 小时亲手选择。")
  val respondGroup = social.post.in("group" / "respond").in(jsonBody[GroupRespondRequest])
    .out(jsonBody[Group]).summary("本人回应永久群表决或邀请").description(AgentText.csrf + "接受后加入，拒绝后关闭邀请。")
  val inviteGroup = social.post.in("group" / "invite").in(jsonBody[GroupInviteRequest])
    .out(jsonBody[Invitation]).summary("群主邀请永久好友").description(AgentText.csrf + "仅限已成立且未满 50 人的群。")
  val leaveGroup = social.post.in("group" / "leave").in(jsonBody[GroupRequest])
    .out(statusCode(StatusCode.NoContent)).summary("退出永久群").description(AgentText.csrf + "群主离开时由最早加入的成员继任。仅限人类本人，Agent 凭证返回 403 humanOnly（M6.2）。")

  val endpoints: List[AnyEndpoint] = List(
    saveAsGroup, respondGroup, inviteGroup, leaveGroup,
    requests, dismissMissed, inviteCircle, relations, acquaint, promote, respond, remove, block, unblock,
    createCircle, respondCircle, joinCircle, leaveCircle, renameCircle, setOpenness, nearbyCircles
  )

  def serverEndpoints(auth: Auth, api: SocialApi): List[ServerEndpoint[Any, IO]] = List(
    saveAsGroup.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => req => api.saveAsGroup(actor, req)),
    respondGroup.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => req => api.respondGroup(actor, req)),
    inviteGroup.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => req => api.inviteGroup(actor, req)),
    leaveGroup.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => req => api.leaveGroup(actor, req)),
    requests.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => _ => api.requests(actor)),
    dismissMissed.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => req => api.dismissMissed(actor, req)),
    inviteCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => req => api.inviteCircle(actor, req)),
    relations.serverSecurityLogic(auth.authenticate).serverLogicSuccess(actor => _ => api.relations(actor)),
    acquaint.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.acquaint(actor, request)),
    promote.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => request => api.promote(actor, request)),
    respond.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.respond(actor, request)),
    remove.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => request => api.remove(actor, request)),
    block.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.block(actor, request)),
    unblock.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => request => api.unblock(actor, request)),
    createCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.createCircle(actor, request)),
    respondCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.respondCircle(actor, request)),
    joinCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.joinCircle(actor, request)),
    leaveCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.leaveCircle(actor, request)),
    renameCircle.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.renameCircle(actor, request)),
    setOpenness.serverSecurityLogic(auth.authenticate).serverLogic(actor => request => api.setOpenness(actor, request)),
    nearbyCircles.serverSecurityLogic(auth.authenticate).serverLogic(actor => _ => api.nearbyCircles(actor))
  )
