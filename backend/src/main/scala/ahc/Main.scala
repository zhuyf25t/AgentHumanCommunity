package ahc

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, Database, HttpServer, MapLoader}
import ahc.services.chat.api.{ChatApi, ConversationAccess}
import ahc.services.identity.api.IdentityApi
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.world.api.WorldApi
import cats.effect.{IO, IOApp, Resource}
import fs2.Stream
import scala.concurrent.duration.*

/** 程序入口：读取配置 → 装配模块 → 启动 HTTP 服务器（README §5）。 */
object Main extends IOApp.Simple:
  val run: IO[Unit] =
    val server = for
      config <- Resource.eval(AppConfig.load)
      map <- Resource.eval(MapLoader.load(config.mapPath))
      xa <- Database.resource(config.db)
      world <- Resource.make(WorldApi.live(map, xa))(_.snapshotAll)
      snapshots = Stream.awakeEvery[IO](30.seconds).evalMap { _ =>
        world.snapshotAll.handleErrorWith(error => IO.println(s"世界快照写入失败，将在下一轮重试（${error.getClass.getSimpleName}）"))
      }.compile.drain
      _ <- Resource.make(snapshots.start)(_.cancel)
      info <- Resource.eval(world.info)
      gateway <- Gateway.live(world, GatewayTiming.from(info.rules))
      identity = IdentityApi.live(xa)
      chat = ChatApi.live(xa, ConversationAccess.denyAll)
      app = ApiRouter.httpApp(Auth.live(identity), identity, ProfileApi.live(xa), world, gateway, chat,
        config.cookieSecure, config.publicOrigin)
      http <- HttpServer.resource(config, app)
    yield http
    server.useForever
