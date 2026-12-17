package services.world.api

import cats.effect.{IO, Ref, Resource}
import cats.effect.std.{Queue, QueueSource}
import services.identity.objects.AccountId
import services.social.objects.CircleId
import services.system.api.{ArtRuntime, Connection, KeyedLocks}
import services.system.objects.{ArtSnapshot, LocalKey}
import services.world.objects.*
import services.world.utils.WorldEdit

/** One runtime per process. The second map protects work that has not committed yet. */
final class WorldRuntime private (
  private[world] val rules: GameRules,
  private[world] val art: ArtRuntime,
  private[world] val current: Ref[IO, (WorldState, Map[AccountId, Set[Location]])],
  private[world] val locks: KeyedLocks[AccountId],
  private[world] val editKey: LocalKey[WorldEdit],
  private[world] val refreshQueue: Queue[IO, AccountId],
  private[world] val events: Queue[IO, WorldNotice]
):
  private[world] def replaceZoneLandmarks(
    scenes: Set[SceneId], valid: Map[CircleId, CircleLandmark]
  ): IO[Unit] =
    def local(mark: CircleLandmark): Boolean = mark match
      case CircleLandmark.Seekable(center) => scenes.contains(center.scene)
      case CircleLandmark.AnchorOnly(center) => scenes.contains(center.scene)
    current.update { case (state, pending) =>
      val other = state.landmarks.filterNot((_, mark) => local(mark))
      (state.copy(landmarks = other ++ valid.filter((_, mark) => local(mark))), pending)
    }

  def pinArt(connection: Connection): IO[ArtSnapshot] = art.pin(connection)
  def gameRules: GameRules = rules
  def refreshes: QueueSource[IO, AccountId] = refreshQueue
  def notices: QueueSource[IO, WorldNotice] = events

object WorldRuntime:
  def resource(rules: GameRules, art: ArtRuntime): Resource[IO, WorldRuntime] = Resource.eval {
    val empty = WorldState(Map.empty, Map.empty, Map.empty, Map.empty, Map.empty)
    for
      _ <- IO.fromEither(GameRules.checked(rules).left.map(new IllegalArgumentException(_)))
      state <- Ref.of[IO, (WorldState, Map[AccountId, Set[Location]])]((empty, Map.empty))
      locks <- KeyedLocks.create[AccountId]
      refresh <- Queue.bounded[IO, AccountId](4096)
      events <- Queue.unbounded[IO, WorldNotice]
    yield new WorldRuntime(rules, art, state, locks, LocalKey.fresh[WorldEdit](), refresh, events)
  }
