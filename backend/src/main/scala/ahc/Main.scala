package ahc

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, Database, HttpServer, MapLoader}
import ahc.services.chat.api.{ChatApi, ConversationAccess}
import ahc.services.chat.objects.{AccessMode, ConversationKind}
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.social.api.SocialApi
import ahc.services.world.api.WorldApi
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{Deferred, IO, IOApp, Resource}
import doobie.Transactor
import fs2.Stream
import scala.concurrent.duration.*

/** 程序入口：读取配置 → 装配模块 → 启动 HTTP 服务器（README §5）。 */
object Main extends IOApp.Simple:
  /** SocialApi 创建后交付权限实现；只在两个服务都就绪后启动 HTTP。 */
  private[ahc] def chatAndSocial(xa: Transactor[IO], world: WorldApi): IO[(ChatApi, SocialApi)] =
    for
      ready <- Deferred[IO, ConversationAccess]
      access = new ConversationAccess:
        def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
          ready.get.flatMap(_.check(actor, conversation, mode))
        def charge(actor: Actor, conversation: ConversationId): IO[Either[CommandError, Unit]] =
          ready.get.flatMap(_.charge(actor, conversation))
        def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit] =
          ready.get.flatMap(_.posted(conversation, author, at))
        def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] =
          ready.get.flatMap(_.readable(actor))
      chat = ChatApi.live(xa, access)
      social <- SocialApi.live(xa, chat, world)
      _ <- ready.complete(social.access)
    yield (chat, social)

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
      movement = Stream.awakeEvery[IO](100.millis).evalMap { _ =>
        world.advance.handleErrorWith(error => IO.println(s"世界路径推进失败，将在下一轮重试（${error.getClass.getSimpleName}）"))
      }.compile.drain
      _ <- Resource.make(movement.start)(_.cancel)
      info <- Resource.eval(world.info)
      gateway <- Gateway.live(world, GatewayTiming.from(info.rules))
      identity = IdentityApi.live(xa)
      services <- Resource.eval(chatAndSocial(xa, world))
      (chat, social) = services
      sweeps = Stream.awakeEvery[IO](SocialApi.sweepInterval).evalMap { _ =>
        social.sweepCircles.handleErrorWith(error => IO.println(s"圈状态更新失败，将在下一轮重试（${error.getClass.getSimpleName}）"))
      }.compile.drain
      _ <- Resource.make(sweeps.start)(_.cancel)
      app = ApiRouter.httpApp(Auth.live(identity, gateway), identity, ProfileApi.live(xa), world, gateway, chat, social,
        config.cookieSecure, config.publicOrigin)
      http <- HttpServer.resource(config, app)
    yield http
    server.useForever
