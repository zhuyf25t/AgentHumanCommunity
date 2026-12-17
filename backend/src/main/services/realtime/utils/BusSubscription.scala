package services.realtime.utils

import cats.effect.{Deferred, IO}
import scala.concurrent.duration.*
import services.identity.objects.AccountId
import services.realtime.objects.*

private[realtime] final case class BusSubscription(
  account: Option[AccountId],
  capacity: Int,
  items: Vector[BusItem] = Vector.empty,
  waiting: Option[Deferred[IO, Unit]] = None,
  dropped: DroppedCount = DroppedCount.zero,
  lastWarning: Option[FiniteDuration] = None
):
  private[realtime] def accepts(item: BusItem): Boolean =
    account.forall { id =>
      item match
        case BusItem.Domain(audience, _) => audience.contains(id)
        case BusItem.AskPosted(owner, _) => owner == id
        case BusItem.AskClosed(owner, _) => owner == id
        case BusItem.SelfChanged(_) => false
    }

  private[realtime] def append(item: BusItem, at: FiniteDuration): BusSubscription =
    val full = items.size >= capacity
    copy(
      items = (if full then items.tail else items) :+ item,
      waiting = None,
      dropped = if full then DroppedCount.increment(dropped) else dropped,
      lastWarning = if full && lastWarning.forall(t => at - t >= 10.seconds) then Some(at) else lastWarning
    )

  private[realtime] def pop: BusSubscription = copy(items = items.drop(1))
  private[realtime] def await(signal: Deferred[IO, Unit]): BusSubscription = copy(waiting = Some(signal))
