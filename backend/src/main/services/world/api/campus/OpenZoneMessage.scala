package services.world.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.system.api.{APIMessage, Connection, KeyedLocks, LiveCapable, Transactions}
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason}
import services.world.objects.*
import services.world.utils.{CampusChecks, ZoneMaintenance}

/** Restore one closed zone. All database work precedes the exclusive, in-memory
  * replacement of landmarks and publication of Open.
  */
final case class OpenZoneMessage(zone: ZoneId)
    (using world: WorldRuntime, realtime: RealtimeRuntime,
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

  private def reopen(current: ArtSnapshot): EitherT[IO, CommandError, Unit] =
    for
      _ <- EitherT.cond[IO](current.pendingCampus.isEmpty, (), conflict)
      _ <- if current.reopening.contains(zone) then EitherT(world.art.clearReopening(zone, current))
           else EitherT.rightT[IO, CommandError](())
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
      // 升级前已关闭的区也可能遗留未消散的圈。开区只允许空地标。
      _ <- ZoneMaintenance.dissolve(zone, expected)
      _ <- EitherT(world.art.reopen(zone, expected)(world.replaceZoneLandmarks(scenes, Map.empty)))
      _ <- EitherT.right[CommandError](ZoneMaintenance.notifyPages)
    yield ()
