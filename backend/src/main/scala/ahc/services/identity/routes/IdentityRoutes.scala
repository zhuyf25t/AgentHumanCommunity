package ahc.services.identity.routes

import ahc.infrastructure.Auth
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, LoginRequest, RegisterRequest}
import ahc.services.identity.objects.IdentityTypes.SessionToken
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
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
      .summary("我是谁")
      .description("返回当前请求的主体。via 表示本次请求使用的凭证：Human = 浏览器会话，Agent = Agent 凭证。未登录时返回 Unauthenticated。")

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

  val endpoints: List[AnyEndpoint] = List(me, register, login, logout)

  private def sessionCookie(value: String, maxAge: Long, secure: Boolean): CookieValueWithMeta =
    CookieValueWithMeta.unsafeApply(value, path = Some("/"), maxAge = Some(maxAge),
      httpOnly = true, secure = secure, sameSite = Some(Cookie.SameSite.Strict))

  def serverEndpoints(auth: Auth, identity: IdentityApi, cookieSecure: Boolean): List[ServerEndpoint[Any, IO]] =
    def withSession(result: (SessionToken, Actor)): (CookieValueWithMeta, Actor) =
      val (token, actor) = result
      (sessionCookie(token.value, 30L * 24 * 60 * 60, cookieSecure), actor)

    List(
      me.serverSecurityLogic(auth.authenticate).serverLogicSuccess(actor => _ => IO.pure(actor)),
      register.serverLogic(req => identity.register(req).map(_.map(withSession))),
      login.serverLogic(req => identity.login(req).map(_.map(withSession))),
      logout.serverLogicSuccess { token =>
        token.fold(IO.unit)(identity.logout).as(sessionCookie("", 0, cookieSecure))
      }
    )
