package ahc.infrastructure

import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.realtime.api.Gateway
import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.CommandError
import cats.effect.IO
import sttp.tapir.*

/** 凭证 → Actor（README §7.2）。所有需要登录的端点都以 `securityIn(Auth.credentials)` 声明凭证，
  * 业务逻辑只接收 `Actor`，从不接触原始凭证字符串。
  */
trait Auth: // [FROZEN]
  def authenticate(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]
  def identify(credentials: Auth.Credentials): IO[Either[CommandError, Actor]]

object Auth:
  val sessionCookie = "ahc_session"

  /** (浏览器会话 Cookie, Agent Bearer 凭证)。两者同时出现时返回 `Invalid("credentials", ...)`：一个请求只能代表一种 ActorKind。 */
  type Credentials = (Option[SessionToken], Option[AgentToken])

  val credentials: EndpointInput[Credentials] = // [FROZEN]
    cookie[Option[SessionToken]](sessionCookie).and(auth.bearer[Option[AgentToken]]())

  def live(identity: IdentityApi, gateway: Gateway, limiter: RateLimiter = RateLimiter.unlimited): Auth = new Auth: // [FROZEN]
    private def resolve(credentials: Credentials, requireOpenGate: Boolean): IO[Either[CommandError, Actor]] =
      identity.actorFor(credentials).flatMap {
        case Right(actor) =>
          val key = RateKey.Account(actor.account.id, actor.via)
          if actor.via == ActorKind.Agent then
            gateway.agentSeen(actor.account.id).flatMap { gate =>
              limiter.take(key).map(_.flatMap { _ =>
                Either.cond(!requireOpenGate || gate.blockers.isEmpty, actor, CommandError.Paused(gate.blockers))
              })
            }
          else limiter.take(key).map(_.map(_ => actor))
        case result => IO.pure(result)
      }

    def authenticate(credentials: Credentials): IO[Either[CommandError, Actor]] =
      resolve(credentials, requireOpenGate = true)

    def identify(credentials: Credentials): IO[Either[CommandError, Actor]] =
      resolve(credentials, requireOpenGate = false)

  val m0: Auth = new Auth:
    def authenticate(credentials: Credentials): IO[Either[CommandError, Actor]] =
      IO.pure(Left(CommandError.Unauthenticated))
    def identify(credentials: Credentials): IO[Either[CommandError, Actor]] = authenticate(credentials)

  /** Agent 凭证先通过闸门，人类会话收到 agentOnly。 */
  def agentOnly(auth: Auth)(credentials: Credentials): IO[Either[CommandError, Actor]] =
    auth.authenticate(credentials).map(_.filterOrElse(_.via == ActorKind.Agent, CommandError.Forbidden("agentOnly")))

  /** H 专用端点先记 Agent 在线，再返回 Forbidden("humanOnly")。 */
  def humanOnly(auth: Auth)(credentials: Credentials): IO[Either[CommandError, Actor]] =
    auth.identify(credentials).map(_.filterOrElse(_.via == ActorKind.Human, CommandError.Forbidden("humanOnly")))
