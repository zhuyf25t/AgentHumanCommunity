package services.world.utils

import cats.data.EitherT
import cats.effect.IO
import cats.syntax.all.*
import services.chat.objects.ConversationId
import services.realtime.api.{NotifyCampusMessage, RealtimeRuntime}
import services.social.api.{MaintainCirclesMessage, SocialRuntime}
import services.social.objects.{CircleId, CircleMaintenance}
import services.system.api.{KeyedLocks, Transactions}
import services.system.objects.{ArtSnapshot, CommandError}
import services.world.api.{ListZoneCirclesMessage, WorldRuntime}
import services.world.objects.{CircleLandmark, ZoneId}

/** Run one short transaction per live circle. A failed batch leaves its durable
  * Closing or reopening marker in place until the operation is recovered.
  */
private[world] object ZoneMaintenance:
  private[world] def circles(
    zone: ZoneId, expected: ArtSnapshot, action: CircleMaintenance
  )(using world: WorldRuntime, social: SocialRuntime, realtime: RealtimeRuntime,
    locks: KeyedLocks[ConversationId], tx: Transactions)
    : EitherT[IO, CommandError, Map[CircleId, CircleLandmark]] =
    for
      ids <- EitherT(tx.run(ListZoneCirclesMessage(zone, expected)))
      results <- ids.traverse { id =>
        val message = MaintainCirclesMessage(id, action)(
          using world.art, social, realtime, world, locks, tx)
        EitherT(tx.run(message)).map(_.map(mark => id -> mark))
      }
    yield results.flatten.toMap

  private[world] def notifyPages(using realtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    tx.live(NotifyCampusMessage()).flatMap {
      case Right(_) => IO.unit
      case Left(_) => IO.println("Campus changed, but the page refresh signal was rejected")
    }.handleErrorWith(_ => IO.println("Campus changed, but the page refresh signal failed"))
