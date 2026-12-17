package services.world

import cats.effect.{IO, Resource}
import com.comcast.ip4s.*
import java.nio.file.Path
import java.util.UUID
import services.chat.objects.ConversationId
import services.identity.api.RegisterMessage
import services.identity.objects.{Actor, Email, Handle, Password, RegisterRequest, SessionIssued}
import services.realtime.PilotFixture
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.social.api.SocialRuntime
import services.system.{ServerFixtures, TestDatabase}
import services.system.api.{ArtRuntime, KeyedLocks, Transactions}
import services.system.objects.{AppConfig, DbConfig, DeploymentMode}
import services.world.api.WorldRuntime
import services.world.objects.GameRules

/** Builds the real gateway, registration and lease flow with an isolated database.
  * No background world ticks run here. Tests decide when to advance movement.
  */
private[services] final class WorldFixture private (
  val root: Path,
  val config: AppConfig,
  val tx: Transactions,
  val art: ArtRuntime,
  val world: WorldRuntime,
  val realtime: RealtimeRuntime,
  val social: SocialRuntime,
  val locks: KeyedLocks[ConversationId]
):
  def register(name: String): IO[SessionIssued] =
    for
      secret <- IO(UUID.randomUUID().toString)
      request <- IO.fromEither((for
        email <- Email.parse(s"$name@world.example")
        password <- Password.parse(secret)
        handle <- Handle.parse(name)
      yield RegisterRequest(email, password, handle)).left.map(new IllegalArgumentException(_)))
      result <- tx.run(RegisterMessage(request)(using config))
      session <- IO.fromEither(result.left.map(e => new AssertionError(s"Registration failed: $e")))
    yield session

  def open(session: SessionIssued): Resource[IO, PilotLeaseId] =
    PilotFixture.open(session)(using realtime, tx)

  def pilot(name: String): Resource[IO, (Actor, PilotLeaseId)] =
    Resource.eval(register(name)).flatMap(s => open(s).map(lease => s.actor -> lease))

private[services] object WorldFixture:
  def resource(
    rules: GameRules = GameRules.default.copy(mpRegenPerSec = 0.0)
  ): Resource[IO, WorldFixture] =
    for
      root <- CampusFixtures.withDoors
      database <- TestDatabase.initialized
      fixture <- start(root, database, rules)
    yield fixture

  def start(
    root: Path, database: (DbConfig, Transactions),
    rules: GameRules = GameRules.default.copy(mpRegenPerSec = 0.0)
  ): Resource[IO, WorldFixture] =
    val (db, tx) = database
    val config = AppConfig(ipv4"127.0.0.1", port"8080", "http://localhost:5173", db,
      cookieSecure = false, assetRoot = Some(root), rateUnauthPerMin = 30,
      mode = DeploymentMode.Development, trustProxy = false, serveWeb = false, inviteRequired = false)
    for
      runtimes <- ServerFixtures.assembled(tx, rules, Some(root))
      (art, world, realtime, social, locks) = runtimes
    yield new WorldFixture(root, config, tx, art, world, realtime, social, locks)
