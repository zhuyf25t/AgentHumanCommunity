package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.chat.objects.ConversationId
import services.chat.tables.ConversationTable
import services.realtime.api.RealtimeRuntime
import services.social.objects.{Circle, CircleId, CirclePhase}
import services.social.tables.CircleTable
import services.social.utils.{CircleAccess, CircleMembership, CircleRules, SocialSignals}
import services.system.api.{APIMessage, Connection, KeyedLocks, Transactions}
import services.system.objects.{ArtSnapshot, CommandError, Timestamp}
import services.world.api.{UpdateBodyCircleMessage, WorldRuntime}

/** 在圈行锁内复核接纳期限，固定圈还要防止扫描后有人发言。 */
private[social] final case class SweepCircleMessage(circle: CircleId)(
  using world: WorldRuntime, locks: KeyedLocks[ConversationId], realtime: RealtimeRuntime, tx: Transactions
) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    (for
      snapshot <- EitherT.liftF[IO, CommandError, ArtSnapshot](world.pinArt(connection))
      locked <- EitherT.liftF(CircleTable.lock(connection, circle))
      now <- EitherT.liftF(CircleAccess.now)
      _ <- locked match
        case Some(current) if CircleRules.open(snapshot, current.center) =>
          current.phase match
            case CirclePhase.Proposed(_) if !CircleRules.active(current.phase, now) =>
              end(connection, current, CircleRules.EndReason.Ordinary, now)
            case CirclePhase.Settled =>
              for
                found <- EitherT.liftF[IO, CommandError, Boolean](ConversationTable.lock(connection, current.conversation))
                _ <- CircleAccess.check(found, CommandError.NotFound("conversation"))
                last <- EitherT.liftF(CircleMembership.lastActivity(connection, current))
                _ <-
                  if CircleRules.silent(last, now, world.gameRules) then
                    end(connection, current, CircleRules.EndReason.Silent, now)
                  else EitherT.rightT[IO, CommandError](())
              yield ()
            case _ => EitherT.rightT[IO, CommandError](())
        case _ => EitherT.rightT[IO, CommandError](())
    yield ()).value

  private def end(connection: Connection, current: Circle, reason: CircleRules.EndReason, now: Timestamp)
      : EitherT[IO, CommandError, Unit] =
    for
      ended <- EitherT(CircleMembership.dissolve(connection, current, reason, now, world.gameRules))
      _ <- EitherT(UpdateBodyCircleMessage(circle, None).plan(connection))
      _ <- EitherT(SocialSignals.circle(connection, ended, Set.empty))
    yield ()
