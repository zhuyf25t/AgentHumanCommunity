package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.realtime.api.RealtimeRuntime
import services.social.objects.{CircleId, CirclePhase}
import services.social.tables.CircleTable
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.{UpdateBodyCircleMessage, WorldRuntime}
import services.world.objects.{ZoneId, ZoneStatus}

/** 关区和场景替换时按圈消散，保留原成员的只读历史。重复执行不会重发通知。 */
final case class DissolveZoneCircleMessage(circle: CircleId, zone: ZoneId)(
  using realtime: RealtimeRuntime, world: WorldRuntime,
  locks: KeyedLocks[ConversationId], tx: Transactions
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      snapshot <- EitherT.liftF[IO, CommandError, services.system.objects.ArtSnapshot](world.pinArt(connection))
      locked <- EitherT.liftF(CircleTable.lock(connection, circle))
      _ <- locked.filterNot(_.phase == CirclePhase.Dissolved) match
        case None => EitherT.rightT[IO, CommandError](())
        case Some(current) =>
          val scene = current.center.scene
          val closing = snapshot.campus.scenes.get(scene).exists(_.zoneId == zone) &&
            snapshot.status.get(zone).exists {
              case ZoneStatus.Closing(_) | ZoneStatus.Closed(_) => true
              case ZoneStatus.Open => false
            }
          val replaced = snapshot.pendingCampus.flatMap(_.get(scene)).contains(zone)
          for
            _ <- CircleAccess.check(closing || replaced, CommandError.Conflict(ConflictReason.MaintenanceRequired))
            now <- EitherT.liftF(CircleAccess.now)
            ended <- EitherT(CircleMembership.dissolve(connection, current,
              CircleRules.EndReason.ZoneClosed, now, world.gameRules))
            _ <- EitherT(UpdateBodyCircleMessage(circle, None).plan(connection))
            _ <- EitherT(SocialSignals.circle(connection, ended, Set.empty))
          yield ()
    yield ()).value
