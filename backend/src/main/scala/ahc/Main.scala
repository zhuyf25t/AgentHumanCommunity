package ahc

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, Database, HttpServer}
import ahc.services.identity.api.IdentityApi
import ahc.services.profile.api.ProfileApi
import ahc.services.world.api.WorldApi
import cats.effect.{IO, IOApp}

/** 程序入口：读取配置 → 装配模块 → 启动 HTTP 服务器（README §5）。 */
object Main extends IOApp.Simple:
  val run: IO[Unit] =
    AppConfig.load.flatMap { config =>
      Database.resource(config.db).flatMap { xa =>
        val identity = IdentityApi.live(xa)
        val app = ApiRouter.httpApp(Auth.live(identity), identity, ProfileApi.live(xa), WorldApi.m0Placeholder, config.cookieSecure)
        HttpServer.resource(config, app)
      }.useForever
    }
