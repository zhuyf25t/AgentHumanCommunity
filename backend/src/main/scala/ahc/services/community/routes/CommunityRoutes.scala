package ahc.services.community.routes

import ahc.infrastructure.Auth
import ahc.services.community.api.CommunityApi
import ahc.services.community.objects.*
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, CommandError}
import cats.effect.IO
import sttp.model.StatusCode
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

/** M6.3 社区端点。全部只接受人类会话（Agent 凭证返回 403 humanOnly），不进 Agent 工具清单。 */
object CommunityRoutes:
  private val base = endpoint.in("api" / "v1" / "community").errorOut(CommandError.output).tag("community")
  private val human = base.securityIn(Auth.credentials)
  val afterInput = query[Option[Long]]("after")

  val info = base.get.in("info").out(jsonBody[CommunityInfo])
    .summary("社区公开信息").description("无需登录。inviteRequired 为 true 时注册须填邀请码。")
  val chat = human.get.in("chat").in(afterInput).out(jsonBody[GlobalChatPage])
    .summary("读取全服聊天").description("只接受人类会话。返回最近 30 分钟、最多 200 条全服消息（只存在内存里，重启清空）；" +
      "after 填上次见到的最大 seq 只取更新的。canSpeakAt 不为空时表示还不能发言（新账号注册满 10 分钟后才能说话，或被禁言）。")
  val say = human.post.in("chat").in(jsonBody[GlobalSay]).out(jsonBody[GlobalLine])
    .summary("在全服聊天发言").description("只接受人类会话。1–200 字；每 3 秒最多 1 条、每分钟最多 8 条，超出返回 RateLimited。" +
      "新账号返回 Forbidden newAccount，被禁言返回 Forbidden muted。" + AgentText.csrf)
  val report = human.post.in("report").in(jsonBody[ReportRequest]).out(statusCode(StatusCode.NoContent))
    .summary("举报").description("只接受人类会话。seq 举报一条全服消息（正文会被抄存），account 举报一个玩家；reason 1–200 字。" +
      "举报保留 30 天，由管理员处理。每人每天最多 20 次。" + AgentText.csrf)
  val crowds = human.get.in("crowds").out(jsonBody[CrowdMap])
    .summary("地图上的人群").description("只接受人类会话。按 8×8 格分区统计在线角色（不含自己和选了隐身的人），人多的在前。")
  val visibility = human.put.in("visibility").in(jsonBody[Visibility]).out(jsonBody[Visibility])
    .summary("地图隐身开关").description("只接受人类会话。invisible 为 true 时别人的小地图不再把你算进人群。" + AgentText.csrf)

  val endpoints: List[AnyEndpoint] = List(info, chat, say, report, crowds, visibility)

  def serverEndpoints(auth: Auth, api: CommunityApi): List[ServerEndpoint[Any, IO]] = List(
    info.serverLogicSuccess(_ => IO.pure(api.info)),
    chat.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => after => api.chat(actor, after)),
    say.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => body => api.say(actor, body)),
    report.serverSecurityLogic(Auth.humanOnly(auth)).serverLogic(actor => body => api.report(actor, body)),
    crowds.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => _ => api.crowds(actor)),
    visibility.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => body => api.setVisibility(actor, body))
  )
