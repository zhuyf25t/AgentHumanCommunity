package ahc.services.identity.routes

import ahc.infrastructure.Auth
import ahc.services.identity.objects.Actor
import ahc.shared.ApiJson.*
import ahc.shared.{ApiTags, CommandError}
import cats.effect.IO
import sttp.tapir.*
import sttp.tapir.server.ServerEndpoint

/** identity 模块的端点（README §8.1）。M0 只有 `me`；其余端点由 M1 的 identity 工单加入。 */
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

  val endpoints: List[AnyEndpoint] = List(me)

  def serverEndpoints(auth: Auth): List[ServerEndpoint[Any, IO]] =
    List(me.serverSecurityLogic(auth.authenticate).serverLogicSuccess(actor => _ => IO.pure(actor)))
