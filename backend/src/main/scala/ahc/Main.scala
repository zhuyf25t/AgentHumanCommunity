package ahc

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, Database, HttpServer}
import ahc.services.identity.api.IdentityApi
import ahc.services.world.api.WorldApi
import cats.effect.{IO, IOApp}

/** 程序入口：读取配置 → 装配模块 → 启动 HTTP 服务器（README §5）。 */
object Main extends IOApp.Simple:
  val run: IO[Unit] =
    AppConfig.load.flatMap { config =>
      Database.resource(config.db).flatMap { xa =>
        val identity = IdentityApi.live(xa)
        HttpServer.resource(config, ApiRouter.httpApp(Auth.live(identity), identity, WorldApi.m0Placeholder, config.cookieSecure))
      }.useForever
    }
