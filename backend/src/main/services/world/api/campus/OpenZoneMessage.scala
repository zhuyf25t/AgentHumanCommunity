package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.api.SocialRuntime
import services.social.objects.CircleMaintenance
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable, Transactions}
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason, Timestamp}
import services.world.objects.*
import services.world.utils.{CampusChecks, ZoneMaintenance}

/** Restore one closed zone. All database work precedes the exclusive, in-memory
  * replacement of landmarks and publication of Open.
  */
final case class OpenZoneMessage(zone: ZoneId)
    (using world: WorldRuntime, social: SocialRuntime, realtime: RealtimeRuntime,
      locks: KeyedLocks[ConversationId], tx: Transactions)
    extends APIMessage[Either[CommandError, Unit]] with LiveCapable:

  private val conflict: CommandError = CommandError.Conflict(ConflictReason.MaintenanceRequired)

  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    world.art.read.flatMap { current =>
      current.status.get(zone) match
        case None => IO.pure(Left(CommandError.NotFound("zone")))
        case Some(ZoneStatus.Open) => IO.pure(Right(()))
        case Some(ZoneStatus.Closing(_)) => IO.pure(Left(conflict))
        case Some(ZoneStatus.Closed(_)) => reopen(current).value
    }

  /** Only rows which were actually resumed acquire the interrupted batch's time.
    * Rows still paused keep their original timestamp.
    */
  private def recover(expected: ArtSnapshot): EitherT[IO, CommandError, Unit] =
    expected.reopening.get(zone) match
      case None => EitherT.rightT[IO, CommandError](())
      case Some(at) =>
        for
          _ <- ZoneMaintenance.circles(zone, expected, CircleMaintenance.Pause(at))
          _ <- EitherT(world.art.clearReopening(zone, expected))
        yield ()

  private def reopen(current: ArtSnapshot): EitherT[IO, CommandError, Unit] =
    for
      _ <- EitherT.cond[IO](current.pendingCampus.isEmpty, (), conflict)
      _ <- recover(current)
      base <- EitherT.right[CommandError](world.art.read)
      scenes = CampusChecks.scenes(base.campus, zone)
      state <- EitherT.right[CommandError](world.current.get)
      _ <- EitherT.cond[IO](
        base.campus.zones.find(_.id == zone).exists(z => CampusChecks.canOpen(base.campus, z)) &&
          CampusChecks.empty(scenes, state._1, state._2.values), (), conflict)
      at <- EitherT(world.art.beginReopening(zone, base))
      expected <- EitherT.right[CommandError](world.art.read)
      _ <- EitherT.cond[IO](expected.reopening.get(zone).contains(at) &&
        expected.campus == base.campus, (), conflict)
      _ <- resume(expected, at, scenes)
      _ <- EitherT.right[CommandError](ZoneMaintenance.notifyPages)
    yield ()

  private def resume(
    expected: ArtSnapshot, at: Timestamp, scenes: Set[SceneId]
  ): EitherT[IO, CommandError, Unit] =
    val operation = for
      valid <- ZoneMaintenance.circles(zone, expected, CircleMaintenance.Resume(at))
      _ <- EitherT(world.art.reopen(zone, expected)(world.replaceZoneLandmarks(scenes, valid)))
    yield ()
    operation.leftFlatMap { error =>
      recover(expected).flatMap(_ => EitherT.leftT[IO, Unit](error))
    }
