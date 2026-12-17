package services.system.utils

import cats.effect.{IO, Ref, Resource}
import fs2.Stream
import org.http4s.{Header, HttpApp}
import org.http4s.ember.server.EmberServerBuilder
import org.http4s.server.Server
import org.http4s.server.websocket.WebSocketBuilder2
import org.typelevel.ci.CIString
import scala.concurrent.duration.*
import services.system.objects.AppConfig

private[system] object HttpServer:
  private val close = Header.Raw(CIString("Connection"), "close")
  private val transferEncoding = CIString("Transfer-Encoding")

  /** Ember can only reuse the socket when its request parser knows where the
    * next message starts. A header-only rejection must not advertise keep-alive
    * if the client might still be sending the current body. Never read an
    * unauthorized body merely to drain it, and never retry a write.
    */
  private[system] def closeIfUnread(app: HttpApp[IO]): HttpApp[IO] =
    HttpApp[IO] { request =>
      val hasBody = request.contentLength.exists(_ > 0L) || request.headers.get(transferEncoding).nonEmpty
      if !hasBody then app(request)
      else Ref.of[IO, Boolean](false).flatMap { consumed =>
        val observed = request.body ++ Stream.exec(consumed.set(true))
        app(request.withBodyStream(observed).withHeaders(request.headers)).flatMap { response =>
          consumed.get.map(done => if done then response else response.putHeaders(close))
        }
      }
    }

  private[system] def resource(
    config: AppConfig, app: WebSocketBuilder2[IO] => HttpApp[IO]
  ): Resource[IO, Server] =
    EmberServerBuilder.default[IO]
      .withHost(config.host)
      .withPort(config.port)
      .withIdleTimeout(90.seconds)
      .withShutdownTimeout(5.seconds)
      .withHttpWebSocketApp(builder => closeIfUnread(app(builder)))
      .build
