package ahc

import ahc.infrastructure.{ApiRouter, AppConfig, Auth, Database, Extras, HttpServer, LanDatabase, LanHttp, MapLoader, RateLimiter, RateLimits}
import ahc.services.agent.api.{AgentApi, AgentSettingsApi, CardProposalApi}
import ahc.services.community.api.CommunityApi
import ahc.services.chat.api.{ChatApi, ConversationAccess}
import ahc.services.chat.objects.{AccessMode, ConversationKind}
import ahc.services.chat.objects.ChatTypes.ConversationId
import ahc.services.identity.api.IdentityApi
import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.profile.api.ProfileApi
import ahc.services.realtime.api.{EventBus, Gateway, GatewayTiming}
import ahc.services.social.api.SocialApi
import ahc.services.world.api.WorldApi
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{Deferred, IO, IOApp, Resource}
import cats.syntax.all.*
import doobie.Transactor
import fs2.Stream
import scala.concurrent.duration.*

/** 程序入口：读取配置 → 装配模块 → 启动 HTTP 服务器（README §5）。 */
object Main extends IOApp.Simple:
  /** SocialApi 创建后交付权限实现；只在两个服务都就绪后启动 HTTP。 */
  private[ahc] def chatAndSocial(xa: Transactor[IO], world: WorldApi, bus: EventBus = EventBus.noop): IO[(ChatApi, SocialApi)] =
    for
      ready <- Deferred[IO, ConversationAccess]
      access = new ConversationAccess:
        def check(actor: Actor, conversation: ConversationId, mode: AccessMode): IO[Either[CommandError, Unit]] =
          ready.get.flatMap(_.check(actor, conversation, mode))
        def charge(actor: Actor, conversation: ConversationId): IO[Either[CommandError, Unit]] =
          ready.get.flatMap(_.charge(actor, conversation))
        override private[ahc] def chargeWithNotification(actor: Actor, conversation: ConversationId): IO[Either[CommandError, IO[Unit]]] =
          ready.get.flatMap(_.chargeWithNotification(actor, conversation))
        def posted(conversation: ConversationId, author: AccountId, at: Timestamp): IO[Unit] =
          ready.get.flatMap(_.posted(conversation, author, at))
        def readable(actor: Actor): IO[List[(ConversationId, ConversationKind)]] =
          ready.get.flatMap(_.readable(actor))
        def audience(conversation: ConversationId): IO[List[AccountId]] =
          ready.get.flatMap(_.audience(conversation))
      chat = ChatApi.live(xa, access, events = EventBus.chat(bus))
      social <- SocialApi.live(xa, chat, world, events = EventBus.social(bus))
      _ <- ready.complete(social.access)
    yield (chat, social)

  val run: IO[Unit] = AppConfig.load.flatMap(config => serve(config, reset = false))

  private[ahc] def serve(config: AppConfig, reset: Boolean): IO[Unit] =
    val server = for
      map <- Resource.eval(if config.lan || config.mapBundled then MapLoader.bundled else MapLoader.load(config.mapPath))
      db <- if config.lan then LanDatabase.resource(reset) else Resource.pure[IO, ahc.infrastructure.DbConfig](config.db)
      xa <- Database.resource(db)
      bus <- EventBus.live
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
      gateway <- Gateway.live(world, GatewayTiming.from(info.rules), bus = bus)
      identity = IdentityApi.live(xa, config.inviteRequired)
      services <- Resource.eval(chatAndSocial(xa, world, bus))
      (chat, social) = services
      sweeps = Stream.awakeEvery[IO](SocialApi.sweepInterval).evalMap { _ =>
        social.sweepCircles.handleErrorWith(error => IO.println(s"圈状态更新失败，将在下一轮重试（${error.getClass.getSimpleName}）"))
      }.compile.drain
      _ <- Resource.make(sweeps.start)(_.cancel)
      profile = ProfileApi.live(xa)
      agent <- Resource.eval(AgentApi.live(map, world, social, chat, profile, gateway, bus))
      _ <- agent.listen
      limits = RateLimits.default
      monitoredLimiter <- Resource.eval(RateLimiter.monitored(
        // 桶容量至少等于每分钟次数：同一出口 IP（宿舍、校园网）的人可以一起注册登录，平均速率仍受限。
        limits.copy(unauthenticated = limits.unauthenticated.copy(rate = config.rateUnauthPerMin.toDouble / 60.0,
          burst = math.max(limits.unauthenticated.burst, config.rateUnauthPerMin)))))
      (limiter, logRateStats) = monitoredLimiter
      _ <- Resource.make(logRateStats)(_ => logRateStats)
      rateLimitMaintenance = Stream.awakeEvery[IO](60.seconds).evalMap { _ =>
        limiter.prune *> logRateStats
      }.compile.drain
      _ <- Resource.make(rateLimitMaintenance.start)(_.cancel)
      prune = Stream.awakeEvery[IO](1.hour).evalMap { _ =>
        IdentityApi.pruneExpired(xa).void.handleErrorWith(error =>
          IO.println(s"过期会话清理失败，将在下一轮重试（${error.getClass.getSimpleName}）"))
      }.compile.drain
      _ <- Resource.make(prune.start)(_.cancel)
      health = { import doobie.implicits.*; sql"SELECT 1".query[Int].unique.transact(xa).map(_ == 1) }
      community <- Resource.eval(CommunityApi.live(xa, world, config.inviteRequired))
      reportPrune = Stream.awakeEvery[IO](1.hour).evalMap { _ =>
        CommunityApi.pruneReports(xa).void.handleErrorWith(error =>
          IO.println(s"过期举报清理失败，将在下一轮重试（${error.getClass.getSimpleName}）"))
      }.compile.drain
      _ <- Resource.make(reportPrune.start)(_.cancel)
      app = ApiRouter.configured(Auth.live(identity, gateway, limiter), identity, profile, world, gateway, chat, social, agent,
        config.cookieSecure, config.publicOrigin, limiter, Option.when(config.lan)(config.port.value),
        serveWeb = config.serveWeb, trustProxy = config.trustProxy, health = health,
        extras = Extras(AgentSettingsApi.live(xa), CardProposalApi.live(xa, profile), community))
      http <- HttpServer.resource(config, app)
      _ <- Resource.eval(IO.whenA(config.lan) {
        LanHttp.addresses(config.port.value).flatMap { info =>
          IO.println(s"本机打开：http://localhost:${config.port.value}") *>
            info.urls.traverse_(url => IO.println(s"把这个地址发给朋友：$url")) *>
            IO.whenA(info.urls.isEmpty)(IO.println("未找到私有 IPv4 地址，请连接同一 Wi-Fi 后重启试玩服。")) *>
            IO.println("按 Ctrl+C 关服。")
        }
      })
    yield http
    server.useForever
