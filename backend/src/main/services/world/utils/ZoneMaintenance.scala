package services.world.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.{NotifyCampusMessage, RealtimeRuntime}
import services.social.api.DissolveZoneCircleMessage
import services.system.api.{KeyedLocks, Transactions}
import services.system.objects.{ArtSnapshot, CommandError}
import services.world.api.{ListZoneCirclesMessage, WorldRuntime}
import services.world.objects.ZoneId

/** 每个圈独立提交。关区中断后重试时，只需要处理仍有效的圈。 */
private[world] object ZoneMaintenance:
  private[world] def dissolve(
    zone: ZoneId, expected: ArtSnapshot
  )(using world: WorldRuntime, realtime: RealtimeRuntime,
    locks: KeyedLocks[ConversationId], tx: Transactions)
      : EitherT[IO, CommandError, Unit] =
    for
      ids <- EitherT(tx.run(ListZoneCirclesMessage(zone, expected)))
      _ <- ids.traverse_(id => EitherT(tx.run(DissolveZoneCircleMessage(id, zone))))
      remaining <- EitherT(tx.run(ListZoneCirclesMessage(zone, expected)))
      _ <- EitherT.cond[IO](remaining.isEmpty, (),
        CommandError.Conflict(services.system.objects.ConflictReason.MaintenanceRequired): CommandError)
    yield ()

  private[world] def notifyPages(using realtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    tx.live(NotifyCampusMessage()).flatMap {
      case Right(_) => IO.unit
      case Left(_) => IO.println("Campus changed, but the page refresh signal was rejected")
    }.handleErrorWith(_ => IO.println("Campus changed, but the page refresh signal failed"))
