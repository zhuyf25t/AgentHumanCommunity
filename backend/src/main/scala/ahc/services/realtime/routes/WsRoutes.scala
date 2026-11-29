package ahc.services.realtime.routes

import ahc.infrastructure.Auth
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.SessionToken
import ahc.services.realtime.api.Gateway
import ahc.shared.CommandError
import cats.effect.IO
import fs2.Stream
import io.circe.syntax.*
import org.http4s.{HttpRoutes, MediaType, Method, Response, Status, Uri}
import org.http4s.headers.`Content-Type`
import org.http4s.server.websocket.WebSocketBuilder2
import org.http4s.websocket.WebSocketFrame
import org.typelevel.ci.CIString

object WsRoutes:
  private val wsPath = Uri.Path.unsafeFromString("/ws")

  private def reject(status: Status, error: CommandError): IO[Response[IO]] =
    IO.pure(Response[IO](status).withEntity(error.asJson.noSpaces)
      .withContentType(`Content-Type`(MediaType.application.json)))

  def routes(identity: IdentityApi, gateway: Gateway, publicOrigin: String, builder: WebSocketBuilder2[IO]): HttpRoutes[IO] =
    HttpRoutes.of[IO] {
      case request if request.method == Method.GET && request.pathInfo == wsPath =>
        val origin = request.headers.get(CIString("Origin")).map(_.toList.map(_.value))
        if !origin.contains(List(publicOrigin)) then reject(Status.Forbidden, CommandError.Forbidden("origin"))
        else if request.headers.get(CIString("Authorization")).nonEmpty then reject(Status.Unauthorized, CommandError.Unauthenticated)
        else
          request.cookies.filter(_.name == Auth.sessionCookie) match
            case cookie :: Nil if cookie.content.nonEmpty =>
              identity.actorFor((Some(SessionToken(cookie.content)), None)).flatMap {
                case Right(actor) if actor.via == ActorKind.Human =>
                  // 握手成功后才启动流。断开、失败或取消均由该流释放 session。
                  builder.withFilterPingPongs(false).build { (incoming: Stream[IO, WebSocketFrame]) =>
                    Stream.resource(gateway.session(actor.account.id)).flatMap { (send, receive) =>
                      send.mergeHaltBoth(incoming.through(receive).drain)
                    }
                  }
                case _ => reject(Status.Unauthorized, CommandError.Unauthenticated)
              }
            case _ => reject(Status.Unauthorized, CommandError.Unauthenticated)
    }
