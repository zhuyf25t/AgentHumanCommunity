package services.system.routes

import cats.data.EitherT
import cats.effect.IO
import services.identity.api.ResolveActorMessage
import services.identity.objects.*
import services.realtime.api.{AgentSeenMessage, GateMessage, RealtimeRuntime}
import services.realtime.objects.PilotLeaseId
import services.system.api.Transactions
import services.system.objects.*
import services.system.utils.RateLimiter
import services.world.objects.Blocker
import sttp.model.Header
import sttp.model.headers.{Cookie, CookieValueWithMeta}
import sttp.tapir.{DecodeResult, EndpointInput, headers}

/** Only authentication receives raw credentials. Short transactions never enclose a long poll. */
final class Auth private[system] (
  tx: Transactions, limiter: RateLimiter
)(using realtime: RealtimeRuntime):
  private[system] def authenticate(
    access: ApiRoute.Secured, credentials: Auth.Credentials
  ): IO[Either[CommandError, Actor]] =
    val (session, bearer) = credentials
    val result = for
      actor <- EitherT(tx.run(ResolveActorMessage(session, bearer)))
      blockers <- actor.via match
        case ActorKind.Agent => EitherT(tx.run(AgentSeenMessage(actor.account.id))).map(_.blockers)
        case ActorKind.Human => EitherT.rightT[IO, CommandError](List.empty[Blocker])
      _ <- EitherT(limiter.take(RateKey.Account(actor.account.id, actor.via)))
      _ <- EitherT.fromEither[IO](admit(actor.via, access, blockers))
    yield actor
    result.value

  private def admit(
    via: ActorKind, access: ApiRoute.Secured, blockers: List[Blocker]
  ): Either[CommandError, Unit] =
    (via, access) match
      case (ActorKind.Human, Access.Agent(_)) =>
        Left(CommandError.Forbidden(ForbiddenReason.AgentOnly))
      case (ActorKind.Agent, Access.Human) =>
        Left(CommandError.Forbidden(ForbiddenReason.HumanOnly))
      case (ActorKind.Agent, _) if access.gated && blockers.nonEmpty =>
        Left(CommandError.Paused(blockers))
      case _ => Right(())

  private[system] def spatial(
    actor: Actor, credentials: Auth.Credentials, lease: Option[PilotLeaseId]
  ): IO[Either[CommandError, Option[PilotLeaseId]]] =
    val pilotRequired = CommandError.Forbidden(ForbiddenReason.Pilot)
    (actor.via, credentials._1, lease) match
      case (ActorKind.Human, Some(session), Some(id)) =>
        realtime.boundTo(actor.account.id, id, session)
          .map(valid => Either.cond(valid, Some(id), pilotRequired))
      case (ActorKind.Human, _, _) => IO.pure(Left(pilotRequired))
      case (ActorKind.Agent, _, None) => IO.pure(Right(None))
      case (ActorKind.Agent, _, Some(_)) =>
        IO.pure(Left(CommandError.Invalid("X-AHC-Pilot", "Agent 不能使用操控页凭证")))

  private[system] def recheck(
    credentials: Auth.Credentials, expected: Actor
  ): IO[Either[CommandError, Unit]] =
    tx.run(ResolveActorMessage(credentials._1, credentials._2)).flatMap {
      case Right(actor) if actor.via == ActorKind.Agent && actor.account.id == expected.account.id =>
        tx.run(GateMessage(actor.account.id)).map(_.flatMap { gate =>
          Either.cond(gate.blockers.isEmpty, (), CommandError.Paused(gate.blockers))
        })
      case _ => IO.pure(Left(CommandError.Unauthenticated))
    }

object Auth:
  type Credentials = (Option[SessionToken], Option[AgentToken])
  val sessionCookie: String = "ahc_session"

  // Parse every Cookie line. Looking up just the first cookie discards ambiguous duplicates.
  private def session(fields: List[Header]): DecodeResult[Option[SessionToken]] =
    val matches = fields.filter(_.is("Cookie")).flatMap(_.value.split(";").toList)
      .map(_.trim).map(_.span(_ != '=')).filter(_._1.trim == sessionCookie)
    matches match
      case Nil => DecodeResult.Value(None)
      case (_, raw) :: Nil if raw.startsWith("=") =>
        DecodeResult.Value(Some(SessionToken.fromCookie(raw.drop(1))))
      case _ => DecodeResult.Mismatch("one session cookie", "ambiguous")

  private def bearer(fields: List[Header]): DecodeResult[Option[AgentToken]] =
    fields.filter(_.is("Authorization")).map(_.value) match
      case Nil => DecodeResult.Value(None)
      case raw :: Nil if raw.matches("(?i)Bearer [^,\\s]+") =>
        DecodeResult.Value(Some(AgentToken.fromBearer(raw.drop(7))))
      case _ => DecodeResult.Mismatch("one Bearer credential", "invalid")

  // The inverse never serializes secrets, even when rendering a request for diagnostics.
  val credentials: EndpointInput[Credentials] = headers.mapDecode { fields =>
    session(fields).flatMap(token => bearer(fields).map(agent => (token, agent)))
  }(_ => Nil)
  val logoutCookie: EndpointInput[Option[SessionToken]] = headers.mapDecode(session)(_ => Nil)

  private def cookie(value: String, age: Long)(using config: AppConfig): CookieValueWithMeta =
    val lan = config.mode == DeploymentMode.LAN
    CookieValueWithMeta.unsafeApply(
      value, path = Some("/"), maxAge = Some(age), httpOnly = true,
      secure = !lan && (config.cookieSecure || config.mode == DeploymentMode.Production),
      sameSite = Some(if lan then Cookie.SameSite.Lax else Cookie.SameSite.Strict)
    )

  def issued(result: SessionIssued)(using config: AppConfig): (CookieValueWithMeta, Actor) =
    (cookie(SessionToken.forCookie(result.session), 2592000L), result.actor)

  def cleared(using config: AppConfig): CookieValueWithMeta = cookie("", 0L)
