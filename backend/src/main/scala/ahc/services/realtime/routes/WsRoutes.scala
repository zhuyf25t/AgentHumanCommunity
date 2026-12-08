package ahc.services.realtime.routes

import ahc.infrastructure.{Auth, LanHttp}
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.{AccountId, SessionToken}
import ahc.services.realtime.api.Gateway
import ahc.services.realtime.objects.{ClientFrame, ServerFrame}
import ahc.shared.CommandError
import cats.effect.IO
import fs2.Stream
import io.circe.parser.decode
import io.circe.syntax.*
import org.http4s.{HttpRoutes, MediaType, Method, Response, Status, Uri}
import org.http4s.headers.`Content-Type`
import org.http4s.server.websocket.WebSocketBuilder2
import org.http4s.websocket.WebSocketFrame
import org.typelevel.ci.CIString

object WsRoutes:
  private val traceWalks = sys.env.get("AHC_WALK_TRACE").contains("true")

  /** Opt-in transport diagnostics for matching browser walks with frames emitted on the same connection. */
  private final class WalkTrace(account: AccountId):
    private val id = java.util.UUID.randomUUID()
    def record(event: String, details: String = ""): IO[Unit] =
      IO.realTimeInstant.flatMap(at => IO.println(s"AHC_WALK_TRACE event=$event connection=$id account=${account.value} utc=$at$details"))

    def received(frame: WebSocketFrame): IO[Unit] = frame match
      case t: WebSocketFrame.Text => decode[ClientFrame](t.str) match
        case Right(ClientFrame.Walk(dir, seq)) => record("walk", s" dir=$dir seq=${seq.getOrElse("-")}")
        case _ => IO.unit
      case _ => IO.unit

    def sending(frame: WebSocketFrame): IO[Unit] = frame match
      case t: WebSocketFrame.Text => decode[ServerFrame](t.str) match
        case Right(ServerFrame.Status(self, _)) =>
          val tile = self.avatar.tile
          record("status", s" tile=${tile.x},${tile.y} facing=${self.avatar.facing}")
        case _ => IO.unit
      case end: WebSocketFrame.Close if end.closeCode == 1013 => record("overflow", " code=1013")
      case _ => IO.unit

  private val wsPath = Uri.Path.unsafeFromString("/ws")

  private def reject(status: Status, error: CommandError): IO[Response[IO]] =
    IO.pure(Response[IO](status).withEntity(error.asJson.noSpaces)
      .withContentType(`Content-Type`(MediaType.application.json)))

  def routes(identity: IdentityApi, gateway: Gateway, publicOrigin: String, builder: WebSocketBuilder2[IO],
      lanMode: Boolean = false): HttpRoutes[IO] =
    HttpRoutes.of[IO] {
      case request if request.method == Method.GET && request.pathInfo == wsPath =>
        val origin = request.headers.get(CIString("Origin")).map(_.toList.map(_.value))
        val allowed = if lanMode then LanHttp.validOrigin(request, required = true) else origin.contains(List(publicOrigin))
        if !allowed then reject(Status.Forbidden, CommandError.Forbidden("origin"))
        else if request.headers.get(CIString("Authorization")).nonEmpty then reject(Status.Unauthorized, CommandError.Unauthenticated)
        else
          request.cookies.filter(_.name == Auth.sessionCookie) match
            case cookie :: Nil if cookie.content.nonEmpty =>
              identity.actorFor((Some(SessionToken(cookie.content)), None)).flatMap {
                case Right(actor) if actor.via == ActorKind.Human =>
                  // 握手成功后才启动流。断开、失败或取消均由该流释放 session。
                  builder.withFilterPingPongs(false).build { (incoming: Stream[IO, WebSocketFrame]) =>
                    Stream.resource(gateway.session(actor.account.id, home = request.params.get("view").contains("home"))).flatMap { (send, receive) =>
                      if traceWalks then
                        val trace = new WalkTrace(actor.account.id)
                        val traffic = send.evalTap(trace.sending).mergeHaltBoth(incoming.evalTap(trace.received).through(receive).drain)
                        (Stream.eval(trace.record("open")).drain ++ traffic).onFinalize(trace.record("close"))
                      else send.mergeHaltBoth(incoming.through(receive).drain)
                    }
                  }
                case _ => reject(Status.Unauthorized, CommandError.Unauthenticated)
              }
            case _ => reject(Status.Unauthorized, CommandError.Unauthenticated)
    }
