package services.realtime.routes

import cats.effect.{IO, Ref}
import org.http4s.{HttpRoutes, Method, Request}
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString
import services.identity.api.ResolveActorMessage
import services.identity.objects.{ActorKind, SessionToken}
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PageKind
import services.realtime.utils.SocketProtocol
import services.system.api.{Connection, Transactions}
import services.system.objects.{AppConfig, CommandError, ForbiddenReason, Timestamp}
import services.system.routes.{Csrf, HttpErrors}

object WsRoutes:
  private type MatchLogin = SessionToken => Boolean
  private type ReadExpiry = Connection => IO[Option[Timestamp]]

  private[realtime] def page(request: Request[IO]): Either[CommandError, PageKind] =
    request.uri.query.toVector.collect { case ("view", value) => value } match
      case Vector() => Right(PageKind.World)
      case Vector(Some("home")) => Right(PageKind.Home)
      case _ => Left(CommandError.Invalid("view", "Expected a single view=home or no view"))

  private[realtime] def session(request: Request[IO]): Option[SessionToken] =
    if request.headers.headers.exists(_.name == CIString("Authorization")) then None
    else
      // Inspect all cookie lines before parsing the value. A second damaged cookie
      // must not disappear during header normalization and leave the first valid.
      val cookies = request.headers.headers.filter(_.name == CIString("Cookie"))
        .flatMap(_.value.split(";").toList.map(_.trim))
        .filter(_.takeWhile(_ != '=').trim == "ahc_session")
      cookies match
        case List(pair) if pair.startsWith("ahc_session=") =>
          val token = pair.stripPrefix("ahc_session=")
          Option.when(token.nonEmpty && !token.exists(c => c.isWhitespace || c == ','))(
            SessionToken.fromCookie(token))
        case _ => None

  def routes(builder: WebSocketBuilder2[IO])(
    using config: AppConfig, realtime: RealtimeRuntime, tx: Transactions
  ): HttpRoutes[IO] =
    HttpRoutes.of[IO] {
      case req if req.method == Method.GET && req.pathInfo.renderString == "/ws" =>
        val unauthorized = IO.pure(HttpErrors.response(CommandError.Unauthenticated))
        if !Csrf.checkOrigin(req, config) then
          IO.pure(HttpErrors.response(CommandError.Forbidden(ForbiddenReason.Origin)))
        else (page(req), session(req)) match
          case (_, None) => unauthorized
          case (Left(error), _) => IO.pure(HttpErrors.response(error))
          case (Right(view), Some(token)) =>
            Ref.of[IO, Option[(MatchLogin, ReadExpiry)]](None).flatMap { binding =>
              def bind(same: MatchLogin, expires: ReadExpiry): IO[Unit] = binding.set(Some((same, expires)))
              tx.run(ResolveActorMessage(Some(token), None, Some(bind))).flatMap {
                case Right(actor) if actor.via == ActorKind.Human =>
                  binding.get.flatMap {
                    case Some((same, expires)) =>
                      val badUpgrade = IO.pure(HttpErrors.response(
                        CommandError.Invalid("upgrade", "Expected WebSocket upgrade")))
                      builder.withFilterPingPongs(false).withDefragment(true)
                        .withOnNonWebSocketRequest(badUpgrade)
                        .withOnHandshakeFailure(badUpgrade)
                        .build(SocketProtocol.session(actor.account.id, view, config.walkTrace, same, expires))
                    case None => unauthorized
                  }
                case _ => unauthorized
              }
            }
    }
