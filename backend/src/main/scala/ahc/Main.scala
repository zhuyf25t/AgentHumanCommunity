package ahc

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, HttpServer}
import ahc.services.world.api.WorldApi
import cats.effect.{IO, IOApp}

/** 程序入口：读取配置 → 装配模块 → 启动 HTTP 服务器（README §5）。 */
object Main extends IOApp.Simple:
  val run: IO[Unit] =
    AppConfig.load.flatMap { config =>
      HttpServer.resource(config, ApiRouter.httpApp(Auth.m0, WorldApi.m0Placeholder)).useForever
    }
