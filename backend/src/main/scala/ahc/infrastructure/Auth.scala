package ahc.infrastructure

import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.CommandError
import cats.effect.IO
import sttp.tapir.*

/** 凭证 → Actor（README §7.2）。所有需要登录的端点都以 `securityIn(Auth.credentials)` 声明凭证，
  * 业务逻辑只接收 `Actor`，从不接触原始凭证字符串。
  */
trait Auth: // [FROZEN]
  def authenticate(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]

object Auth:
  val sessionCookie = "ahc_session"

  /** (浏览器会话 Cookie, Agent Bearer 凭证)。两者同时出现时返回 `Invalid("credentials", ...)`：一个请求只能代表一种 ActorKind。 */
  type Credentials = (Option[SessionToken], Option[AgentToken])

  val credentials: EndpointInput[Credentials] = // [FROZEN]
    cookie[Option[SessionToken]](sessionCookie).and(auth.bearer[Option[AgentToken]]())

  def live(identity: IdentityApi): Auth = identity.actorFor(_) // [FROZEN]

  /** M0：还没有会话与 Agent 凭证的存储（由 M1 的 identity 工单实现）。任何请求都视为未认证。 */
  val m0: Auth = _ => IO.pure(Left(CommandError.Unauthenticated))

  /** 认证后要求人类会话；有效 Agent 凭证返回 Forbidden("humanOnly")。 */
  def humanOnly(auth: Auth)(credentials: Credentials): IO[Either[CommandError, Actor]] =
    import ahc.services.identity.objects.ActorKind
    auth.authenticate(credentials).map(_.filterOrElse(_.via == ActorKind.Human, CommandError.Forbidden("humanOnly")))
