package services.system

import cats.effect.{IO, Resource}
import com.comcast.ip4s.*
import java.nio.file.Path
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.api.SocialRuntime
import services.system.api.{ArtRuntime, KeyedLocks, Transactions}
import services.system.objects.{AppConfig, DbConfig, DeploymentMode}
import services.system.utils.Maintenance
import services.world.api.WorldRuntime
import services.world.objects.GameRules

private[services] object ServerFixtures:
  /** No second pool. Only the transaction interpreter supplied by the test has a database. */
  private[services] def world(
    tx: Transactions, rules: GameRules = GameRules.default, assetRoot: Option[Path] = None
  ): Resource[IO, (ArtRuntime, WorldRuntime, RealtimeRuntime)] =
    assembled(tx, rules, assetRoot).map { (art, world, realtime, _, _) => (art, world, realtime) }

  private[services] def assembled(
    tx: Transactions, rules: GameRules = GameRules.default, assetRoot: Option[Path] = None
  ): Resource[IO, (ArtRuntime, WorldRuntime, RealtimeRuntime, SocialRuntime, KeyedLocks[ConversationId])] =
    val config = AppConfig(ipv4"127.0.0.1", port"8080", "http://localhost:5173",
      DbConfig("", "", ""), cookieSecure = false, assetRoot = assetRoot, rateUnauthPerMin = 10,
      mode = DeploymentMode.Development, trustProxy = false, serveWeb = false, inviteRequired = false)
    for
      art <- ArtRuntime.bootstrap(config, tx)
      world <- WorldRuntime.resource(rules, art)
      realtime <- RealtimeRuntime.resource(using world, tx, art)
      social <- SocialRuntime.resource
      locks <- Resource.eval(KeyedLocks.create[ConversationId])
      _ <- Resource.eval(new Maintenance(assetRoot)(using tx, art, world, social, realtime, locks).restore)
    yield (art, world, realtime, social, locks)
