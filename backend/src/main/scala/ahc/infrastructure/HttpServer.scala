package ahc.infrastructure

import cats.effect.{IO, Resource}
import org.http4s.HttpApp
import org.http4s.ember.server.EmberServerBuilder
import org.http4s.server.Server
import org.http4s.server.websocket.WebSocketBuilder2

/** HTTP 端点与 WebSocket 升级共用 Ember 服务器。 */
object HttpServer:
  def resource(config: AppConfig, app: WebSocketBuilder2[IO] => HttpApp[IO]): Resource[IO, Server] =
    EmberServerBuilder
      .default[IO]
      .withHost(config.host)
      .withPort(config.port)
      .withHttpWebSocketApp(app)
      .build
