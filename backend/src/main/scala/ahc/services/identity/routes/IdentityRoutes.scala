package ahc.services.identity.routes

import ahc.infrastructure.Auth
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, AgentCredential, AgentLink, LoginRequest, PairingCodeIssued, PairRequest, RegisterRequest}
import ahc.services.identity.objects.IdentityTypes.SessionToken
import ahc.shared.ApiJson.*
import ahc.shared.{AgentText, ApiTags, CommandError}
import cats.effect.IO
import sttp.model.StatusCode
import sttp.model.headers.{Cookie, CookieValueWithMeta}
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

/** identity 模块的端点（README §8.1）。 */
object IdentityRoutes:

  val me: Endpoint[Auth.Credentials, Unit, CommandError, Actor, Any] = // [FROZEN]
    endpoint.get
      .in("api" / "v1" / "identity" / "me")
      .securityIn(Auth.credentials)
      .errorOut(CommandError.output)
      .out(jsonBody[Actor])
      .tag("identity")
      .tag(ApiTags.agentTool)
      .summary("查询你的账号身份")
      .description("用你的有效凭证查询本次请求的账号与凭证类型。via 为 Agent 表示 Agent 凭证，为 Human 表示浏览器会话。闸门关闭时也可调用。" + AgentText.freeQuery)

  private val identityPost = endpoint.post.in("api" / "v1" / "identity")
    .errorOut(CommandError.output)
    .tag("identity")

  // 明确声明请求体解码错误的格式，覆盖 OpenAPI 工具推断的 400 响应。
  private val jsonPost = identityPost.errorOutVariantPrepend[CommandError](
    oneOfVariantValueMatcher(StatusCode.BadRequest, jsonBody[CommandError]) { case _: CommandError.Invalid => true }
  )

  private val sessionOutput = setCookie(Auth.sessionCookie).and(jsonBody[Actor])

  val register = jsonPost.in("register")
    .in(jsonBody[RegisterRequest])
    .out(sessionOutput)
    .summary("注册账号并创建会话")

  val login = jsonPost.in("login")
    .in(jsonBody[LoginRequest])
    .out(sessionOutput)
    .summary("登录并创建会话")

  val logout = identityPost.in("logout")
    .in(cookie[Option[SessionToken]](Auth.sessionCookie))
    .out(statusCode(StatusCode.NoContent))
    .out(setCookie(Auth.sessionCookie))
    .summary("结束当前会话")

  private val noStore = header("Cache-Control", "no-store")

  val pairingCode = identityPost.in("pairing-code")
    .securityIn(Auth.credentials)
    .out(noStore)
    .out(jsonBody[PairingCodeIssued])
    .summary("生成一次性配对码")
    .description("使用人类会话为自己的 Agent 生成 8 位配对码。新码在 10 分钟内有效，生成后此前的码立即失效。需携带 X-AHC-CSRF: 1。")

  val pair = jsonPost.in("agent" / "pair")
    .in(jsonBody[PairRequest])
    .out(noStore)
    .out(jsonBody[AgentCredential])
    .summary("用配对码领取 Agent 凭证")
    .description("用人类在「我的 Agent」页面得到的 8 位配对码换取 Agent 凭证。凭证只返回这一次，请保存在本机，之后以 Authorization: Bearer 调用。需携带 X-AHC-CSRF: 1。")

  val revokeAgent = identityPost.in("agent" / "revoke")
    .securityIn(Auth.credentials)
    .out(statusCode(StatusCode.NoContent))
    .summary("吊销 Agent 凭证")
    .description("使用人类会话吊销自己账号的 Agent 凭证。未配对时也返回 204。需携带 X-AHC-CSRF: 1。")

  val agentLink = endpoint.get.in("api" / "v1" / "identity" / "agent")
    .securityIn(Auth.credentials)
    .errorOut(CommandError.output)
    .out(jsonBody[AgentLink])
    .tag("identity")
    .summary("查询 Agent 配对状态")
    .description("使用人类会话查询自己的账号是否已配对，以及当前 Agent 的配对时间。")

  val endpoints: List[AnyEndpoint] = List(me, register, login, logout, pairingCode, pair, revokeAgent, agentLink)

  def serverEndpoints(auth: Auth, identity: IdentityApi, cookieSecure: Boolean,
      lanMode: Boolean = false): List[ServerEndpoint[Any, IO]] =
    def sessionCookie(value: String, maxAge: Long): CookieValueWithMeta =
      CookieValueWithMeta.unsafeApply(value, path = Some("/"), maxAge = Some(maxAge), httpOnly = true,
        secure = cookieSecure && !lanMode, sameSite = Some(if lanMode then Cookie.SameSite.Lax else Cookie.SameSite.Strict))

    def withSession(result: (SessionToken, Actor)): (CookieValueWithMeta, Actor) =
      val (token, actor) = result
      (sessionCookie(token.value, 30L * 24 * 60 * 60), actor)

    List(
      me.serverSecurityLogic(auth.identify).serverLogicSuccess(actor => _ => IO.pure(actor)),
      register.serverLogic(req => identity.register(req).map(_.map(withSession))),
      login.serverLogic(req => identity.login(req).map(_.map(withSession))),
      logout.serverLogicSuccess { token =>
        token.fold(IO.unit)(identity.logout).as(sessionCookie("", 0))
      },
      pairingCode.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => _ => identity.issuePairingCode(actor)),
      pair.serverLogic(identity.pair),
      revokeAgent.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => _ => identity.revokeAgent(actor)),
      agentLink.serverSecurityLogic(Auth.humanOnly(auth)).serverLogicSuccess(actor => _ => identity.agentLink(actor))
    )
