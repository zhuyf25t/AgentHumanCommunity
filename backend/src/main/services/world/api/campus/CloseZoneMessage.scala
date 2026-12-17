package services.world.api

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.api.SocialRuntime
import services.social.objects.CircleMaintenance
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable, Transactions}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.utils.{CampusChecks, ZoneMaintenance}

/** Locally authorized maintenance task. Closing stops admission before enumerating
  * live circles and avatars. Every child transaction commits or rolls back alone.
  */
final case class CloseZoneMessage(zone: ZoneId)
    (using world: WorldRuntime, social: SocialRuntime, realtime: RealtimeRuntime,
      locks: KeyedLocks[ConversationId], tx: Transactions)
    extends APIMessage[Either[CommandError, Unit]] with LiveCapable:

  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    world.art.read.flatMap { current =>
      current.status.get(zone) match
        case None => IO.pure(Left(CommandError.NotFound("zone")))
        case Some(ZoneStatus.Closed(_)) => IO.pure(Right(()))
        case Some(ZoneStatus.Open | ZoneStatus.Closing(_)) => close().value
    }

  private def close(): EitherT[IO, CommandError, Unit] =
    val conflict: CommandError = CommandError.Conflict(ConflictReason.MaintenanceRequired)
    for
      since <- EitherT(world.art.beginClosing(zone))
      expected <- EitherT.right[CommandError](world.art.read)
      _ <- EitherT.cond[IO](expected.status.get(zone).contains(ZoneStatus.Closing(since)), (), conflict)
      scenes = CampusChecks.scenes(expected.campus, zone)
      _ <- EitherT.right[CommandError](world.replaceZoneLandmarks(scenes, Map.empty))
      _ <- EitherT.right[CommandError](ZoneMaintenance.notifyPages)
      _ <- ZoneMaintenance.circles(zone, expected, CircleMaintenance.Pause(since))
      before <- EitherT.right[CommandError](world.current.get)
      accounts = before._1.online.iterator.collect {
        case (account, avatar) if scenes(avatar.state.scene) => account
      }.toList.sorted
      _ <- accounts.traverse_(id => EitherT(tx.run(EvacuateAvatarMessage(zone, id))))
      _ <- EitherT(tx.run(ListZoneCirclesMessage(zone, expected, requirePaused = true)))
      after <- EitherT.right[CommandError](world.current.get)
      _ <- EitherT.cond[IO](CampusChecks.empty(scenes, after._1, after._2.values), (), conflict)
      _ <- EitherT(world.art.finishClosing(zone))
      _ <- EitherT.right[CommandError](ZoneMaintenance.notifyPages)
    yield ()
