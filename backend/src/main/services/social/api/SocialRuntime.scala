package services.social.api

import cats.effect.{IO, Ref, Resource}
import cats.effect.std.Supervisor
import services.identity.objects.AccountId
import services.social.objects.{CircleId, Opening}
import services.system.api.KeyedLocks
import services.system.objects.Timestamp
import services.world.objects.WorldRevision

/** Volatile timers and private opening lines belong to one running server. */
final class SocialRuntime private (
  private[social] val openings: Ref[IO, Map[Long, Opening]],
  private[social] val scattered: Ref[IO, Map[CircleId, Timestamp]],
  private[social] val vacant: Ref[IO, Map[CircleId, Timestamp]],
  private[social] val tasks: Supervisor[IO],
  private[social] val openingLocks: KeyedLocks[Long],
  private[social] val circleTimers: KeyedLocks[CircleId],
  private[social] val circleRoutes: Ref[IO, Map[AccountId, (CircleId, WorldRevision)]]
)

object SocialRuntime:
  def resource: Resource[IO, SocialRuntime] =
    for
      openings <- Resource.eval(Ref.of[IO, Map[Long, Opening]](Map.empty))
      scattered <- Resource.eval(Ref.of[IO, Map[CircleId, Timestamp]](Map.empty))
      vacant <- Resource.eval(Ref.of[IO, Map[CircleId, Timestamp]](Map.empty))
      locks <- Resource.eval(KeyedLocks.create[Long])
      timers <- Resource.eval(KeyedLocks.create[CircleId])
      routes <- Resource.eval(Ref.of[IO, Map[AccountId, (CircleId, WorldRevision)]](Map.empty))
      tasks <- Supervisor[IO](await = true)
    yield new SocialRuntime(openings, scattered, vacant, tasks, locks, timers, routes)

