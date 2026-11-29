package ahc.infrastructure

import cats.effect.{IO, Resource}
import org.http4s.HttpApp
import org.http4s.ember.server.EmberServerBuilder
import org.http4s.server.Server

/** Ember HTTP 服务器。WebSocket 在 M1 的实时工单中接入（届时改为 withHttpWebSocketApp）。 */
object HttpServer:
  def resource(config: AppConfig, app: HttpApp[IO]): Resource[IO, Server] =
    EmberServerBuilder
      .default[IO]
      .withHost(config.host)
      .withPort(config.port)
      .withHttpApp(app)
      .build
