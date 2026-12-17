package services.system.routes

import cats.data.EitherT
import cats.effect.IO
import scala.reflect.ClassTag
import services.agent.api.WaitMessage
import services.agent.objects.AgentDigest
import services.agent.utils.AgentRuntime
import services.chat.objects.ConversationId
import services.community.api.CommunityRuntime
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.social.api.SocialRuntime
import services.system.api.{APIMessage, ArtRuntime, KeyedLocks, LiveCapable, Transactions}
import services.system.objects.{AppConfig, CommandError}
import services.world.api.WorldRuntime
import sttp.model.Method
import sttp.tapir.{AnyEndpoint, PublicEndpoint, header}
import sttp.tapir.server.ServerEndpoint

/** A registration can be inspected without booting the server or allocating the business runtimes. */
final class ApiRoute private (
  val endpoint: AnyEndpoint,
  val access: Access,
  val mode: Execution,
  val web: Boolean,
  val ipLimit: Boolean,
  val spatial: Boolean,
  private[system] val bind: ApiRoute.Bind[Auth => ServerEndpoint[Any, IO]]
):
  val operationId: String = endpoint.info.name.getOrElse(throw IllegalArgumentException("Missing operationId"))
  val method: Method = endpoint.method.getOrElse(throw IllegalArgumentException(operationId))
  val path: String = endpoint.showPathTemplate(showQueryParam = None)

object ApiRoute:
  type Bind[A] = (
    AppConfig, Transactions, WorldRuntime, RealtimeRuntime,
    SocialRuntime, AgentRuntime, CommunityRuntime, ArtRuntime,
    KeyedLocks[ConversationId]
  ) ?=> A

  type Short = Execution.Read.type | Execution.Write.type
  type Secured = Access.Human.type | Access.Agent | Access.Actor

  private def operationId[M: ClassTag]: String =
    val message = summon[ClassTag[M]].runtimeClass.getSimpleName
    require(message.matches("[A-Z][A-Za-z0-9]*Message"), s"Invalid API class $message")
    message.stripSuffix("Message")

  private def dispatch[T](
    message: APIMessage[Either[CommandError, T]]
  )(using tx: Transactions): IO[Either[CommandError, T]] = tx.run(message)

  private def dispatchLive[T](
    message: APIMessage[Either[CommandError, T]] & LiveCapable
  )(using tx: Transactions): IO[Either[CommandError, T]] = tx.live(message)

  def public[I, T, O, M <: APIMessage[Either[CommandError, T]]: ClassTag](
    spec: PublicEndpoint[I, CommandError, O, Any],
    mode: Short, web: Boolean, ipLimit: Boolean = false
  )(build: Bind[I => M], output: Bind[T => O]): ApiRoute =
    val endpoint = spec.name(operationId[M])
    new ApiRoute(endpoint, Access.Public, mode, web, ipLimit, false, _ =>
      endpoint.serverLogic[IO](input => dispatch(build(input)).map(_.map(output)))
    )

  def secured[I, T, M <: APIMessage[Either[CommandError, T]]: ClassTag](
    spec: PublicEndpoint[I, CommandError, T, Any],
    access: Secured, mode: Short, web: Boolean
  )(build: Bind[(Actor, I) => M]): ApiRoute =
    val endpoint = spec.name(operationId[M]).securityIn(Auth.credentials)
    new ApiRoute(endpoint, access, mode, web, false, false, auth =>
      endpoint.serverSecurityLogic(credentials => auth.authenticate(access, credentials))
        .serverLogic(actor => input => dispatch(build(actor, input)))
    )

  def publicLive[I, T, O,
      M <: (APIMessage[Either[CommandError, T]] & LiveCapable): ClassTag](
    spec: PublicEndpoint[I, CommandError, O, Any], web: Boolean
  )(build: Bind[I => M], output: Bind[T => O]): ApiRoute =
    val endpoint = spec.name(operationId[M])
    new ApiRoute(endpoint, Access.Public, Execution.Live, web, false, false, _ =>
      endpoint.serverLogic[IO](input => dispatchLive(build(input)).map(_.map(output)))
    )

  def securedLive[I, T,
      M <: (APIMessage[Either[CommandError, T]] & LiveCapable): ClassTag](
    spec: PublicEndpoint[I, CommandError, T, Any],
    access: Secured, web: Boolean
  )(build: Bind[(Actor, I) => M]): ApiRoute =
    val endpoint = spec.name(operationId[M]).securityIn(Auth.credentials)
    new ApiRoute(endpoint, access, Execution.Live, web, false, false, auth =>
      endpoint.serverSecurityLogic(credentials => auth.authenticate(access, credentials))
        .serverLogic(actor => input => dispatchLive(build(actor, input)))
    )

  def wait[I](
    spec: PublicEndpoint[I, CommandError, AgentDigest, Any]
  )(build: Bind[(Actor, I) => WaitMessage]): ApiRoute =
    val access: Secured = Access.Agent(GatePolicy.RequireOpen)
    val endpoint = spec.name(operationId[WaitMessage]).securityIn(Auth.credentials)
    new ApiRoute(endpoint, access, Execution.Wait, false, false, false, auth =>
      endpoint.serverSecurityLogic { credentials =>
        auth.authenticate(access, credentials).map(_.map(actor => (actor, credentials)))
      }.serverLogic { case (actor, credentials) => input =>
        dispatchLive(build(actor, input)).flatMap { result =>
          auth.recheck(credentials, actor).map(_.flatMap(_ => result))
        }
      }
    )

  def spatial[I, T, M <: APIMessage[Either[CommandError, T]]: ClassTag](
    spec: PublicEndpoint[I, CommandError, T, Any],
    access: Access.Human.type | Access.Actor
  )(build: Bind[(Actor, I, Option[PilotLeaseId]) => Either[CommandError, M]]): ApiRoute =
    require(access == Access.Human || access.gated, "Agent spatial writes require an open gate")
    val endpoint = spec.name(operationId[M]).securityIn(Auth.credentials)
      .securityIn(header[Option[PilotLeaseId]]("X-AHC-Pilot"))
    new ApiRoute(endpoint, access, Execution.Write, true, false, true, auth =>
      endpoint.serverSecurityLogic { case (session, bearer, headerLease) =>
        val credentials = (session, bearer)
        val checked = for
          actor <- EitherT(auth.authenticate(access, credentials))
          lease <- EitherT(auth.spatial(actor, credentials, headerLease))
        yield (actor, lease)
        checked.value
      }.serverLogic { case (actor, lease) => input =>
        build(actor, input, lease) match
          case Left(error) => IO.pure(Left(error))
          case Right(message) => dispatch(message)
      }
    )
