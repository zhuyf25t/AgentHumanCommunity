package services.system

import cats.effect.{IO, Resource}
import cats.syntax.all.*
import fs2.Stream
import org.http4s.server.Server
import scala.concurrent.duration.*
import services.agent.api.{ConsumeAgentEventMessage, ConsumeWorldNoticeMessage, OpenAgentRuntimeMessage,
  PrimeAgentCirclesMessage, SweepAgentMessage}
import services.agent.utils.AgentRuntime
import services.chat.objects.ConversationId
import services.community.api.{CommunityRuntime, PruneReportsMessage}
import services.identity.api.PruneExpiredCredentialsMessage
import services.realtime.api.{RealtimeRuntime, SubscribeRealtimeMessage}
import services.realtime.objects.BusDelivery
import services.social.api.{SocialRuntime, SweepSocialMessage}
import services.system.api.{ArtRuntime, KeyedLocks, Transactions}
import services.system.objects.{AppConfig, CommandError, Timestamp}
import services.system.routes.ApiRouter
import services.system.utils.{Database, HttpServer, Maintenance, RateLimiter}
import services.world.api.{AdvanceWorldMessage, GetAvatarsMessage, SnapshotWorldMessage, WorldRuntime}
import services.world.objects.GameRules

object Main extends ProcessApp.Simple:
  override def run: IO[Unit] =
    IO.defer(checked(AppConfig.parse(sys.env))).flatMap { config =>
      server(config).use(s => IO.println(s"AHC listening on ${s.address}") *> IO.never[Unit])
    }

  private def checked[A](value: Either[String, A]): IO[A] =
    IO.fromEither(value.left.map(new IllegalArgumentException(_)))

  private[system] def requireSuccess[A](result: IO[Either[CommandError, A]]): IO[A] =
    result.flatMap(value => IO.fromEither(value.left.map(e => new IllegalStateException(e.productPrefix))))

  private[system] final case class Runtimes(
    world: WorldRuntime, realtime: RealtimeRuntime, social: SocialRuntime, agent: AgentRuntime,
    community: CommunityRuntime, art: ArtRuntime, locks: KeyedLocks[ConversationId],
    bus: Stream[IO, BusDelivery], maintenance: Maintenance
  )

  /** No listener or timer. Tests can bind the same services to an in-memory HTTP app. */
  private[system] def runtime(config: AppConfig, tx: Transactions): Resource[IO, Runtimes] =
    Resource.eval(checked(GameRules.checked(GameRules.default))).flatMap(assemble(config, tx, _))

  private def assemble(config: AppConfig, tx: Transactions, rules: GameRules): Resource[IO, Runtimes] =
    for
      art <- ArtRuntime.bootstrap(config, tx)
      locks <- Resource.eval(KeyedLocks.create[ConversationId])
      world <- WorldRuntime.resource(rules, art)
      social <- SocialRuntime.resource
      community <- CommunityRuntime.resource
      realtime <- RealtimeRuntime.resource(using world, tx, art)
      agent <- Resource.eval(requireSuccess(tx.live(OpenAgentRuntimeMessage(rules.observeMaxWaitSec))))
      maintenance = new Maintenance(config.assetRoot)(using tx, art, world, social, realtime, locks)
      _ <- Resource.eval(maintenance.restore)
      subscription <- Resource.eval(requireSuccess(tx.live(SubscribeRealtimeMessage()(using realtime))))
      bus <- subscription
      _ <- Resource.eval(requireSuccess(tx.run(PrimeAgentCirclesMessage()(using agent, world))))
    yield Runtimes(world, realtime, social, agent, community, art, locks, bus, maintenance)

  def server(config: AppConfig): Resource[IO, Server] =
    server(config, enableCommands = true)

  private[system] def server(config: AppConfig, enableCommands: Boolean): Resource[IO, Server] =
    for
      rules <- Resource.eval(checked(GameRules.checked(GameRules.default)))
      valid <- Resource.eval(checked(AppConfig.validate(config)))
      pool <- Database.resource(valid.db)
      tx <- Transactions.resource(pool)
      rt <- assemble(valid, tx, rules)
      result <- listen(valid, tx, rt, Database.health(pool), enableCommands)
    yield result

  private def listen(
    config: AppConfig, tx: Transactions, rt: Runtimes, health: IO[Boolean], enableCommands: Boolean
  ): Resource[IO, Server] =
    given AppConfig = config
    given Transactions = tx
    given WorldRuntime = rt.world
    given RealtimeRuntime = rt.realtime
    given SocialRuntime = rt.social
    given AgentRuntime = rt.agent
    given CommunityRuntime = rt.community
    given ArtRuntime = rt.art
    given KeyedLocks[ConversationId] = rt.locks
    for
      limiter <- RateLimiter.resource
      _ <- Resource.onFinalize(saveWorld(tx))
      _ <- background(tx, rt.bus)
      _ <- rt.maintenance.service(enableCommands)
      http <- HttpServer.resource(config, ApiRouter.httpApp(config, tx, limiter, health))
    yield http

  private def saveWorld(tx: Transactions)(using world: WorldRuntime): IO[Unit] =
    requireSuccess(tx.live(GetAvatarsMessage())).flatMap { avatars =>
      Stream.emits(avatars).covary[IO].parEvalMapUnordered(4) { avatar =>
        requireSuccess(tx.run(SnapshotWorldMessage(avatar.accountId))).attempt
      }.compile.fold(0)((n, result) => if result.isLeft then n + 1 else n).flatMap { failed =>
        IO.raiseWhen(failed > 0)(new IllegalStateException(s"Could not persist $failed avatars"))
      }
    }

  private[system] def supervise(task: String, action: IO[Unit]): IO[Unit] =
    action.handleErrorWith(e => IO.println(s"AHC $task failed (${e.getClass.getSimpleName})").attempt.void)

  private[system] def every(task: String, period: FiniteDuration, action: IO[Unit]): Resource[IO, Unit] =
    Stream.awakeEvery[IO](period).evalMap(_ => supervise(task, action)).compile.drain.background.void

  private[system] def background(tx: Transactions, bus: Stream[IO, BusDelivery])(using
    world: WorldRuntime, realtime: RealtimeRuntime, social: SocialRuntime, agent: AgentRuntime,
    community: CommunityRuntime, art: ArtRuntime, locks: KeyedLocks[ConversationId]
  ): Resource[IO, Unit] =
    given Transactions = tx
    val deliveries = bus.evalMap { delivery =>
      supervise("agent event", requireSuccess(tx.run(ConsumeAgentEventMessage(delivery))))
    }
    val notices = Stream.repeatEval(world.notices.take).evalMap { notice =>
      supervise("world notice", requireSuccess(tx.run(ConsumeWorldNoticeMessage(notice))))
    }
    val sweep = IO.realTimeInstant.flatMap { instant =>
      requireSuccess(tx.live(SweepAgentMessage(Timestamp.fromInstant(instant))))
    }
    for
      _ <- deliveries.compile.drain.background
      _ <- notices.compile.drain.background
      _ <- every("world tick", 100.millis, requireSuccess(tx.live(AdvanceWorldMessage())))
      _ <- every("social sweep", 1.second, requireSuccess(tx.live(SweepSocialMessage())))
      _ <- every("agent sweep", 1.second, sweep)
      _ <- every("world snapshot", 30.seconds, saveWorld(tx))
      _ <- every("session pruning", 1.hour, requireSuccess(tx.run(PruneExpiredCredentialsMessage())).void)
      _ <- every("report pruning", 1.hour, requireSuccess(tx.run(PruneReportsMessage())).void)
    yield ()
