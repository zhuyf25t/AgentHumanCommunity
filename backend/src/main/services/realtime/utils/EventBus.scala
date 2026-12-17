package services.realtime.utils

import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.Queue
import cats.syntax.all.*
import fs2.Stream
import java.util.UUID
import services.identity.objects.AccountId
import services.realtime.objects.*

private[realtime] final class EventBus(
  state: Ref[IO, Option[Map[UUID, BusSubscription]]],
  warnings: Queue[IO, (UUID, DroppedCount)]
):
  private[realtime] def publish(item: BusItem): IO[Unit] = IO.uncancelable { _ =>
    IO.monotonic.flatMap { now =>
      state.modify {
        case None => None -> IO.println("realtime bus closed, publication skipped")
        case Some(subs) =>
          val updates = subs.collect {
            case (id, sub) if sub.accepts(item) => id -> sub.append(item, now)
          }
          val signals = updates.toList.traverse_ { case (id, next) =>
            val old = subs(id)
            old.waiting.traverse_(_.complete(()).void) *>
              warnings.tryOffer((id, next.dropped)).void.whenA(old.lastWarning != next.lastWarning)
          }
          Some(subs ++ updates) -> signals
      }.flatten
    }
  }

  private[realtime] def subscribe(
    account: Option[AccountId], capacity: Int
  ): Resource[IO, Stream[IO, BusDelivery]] =
    val register = for
      _ <- IO.raiseWhen(capacity <= 0)(new IllegalArgumentException("Subscription capacity must be positive"))
      id <- IO(UUID.randomUUID())
      _ <- state.modify {
        case Some(subs) => Some(subs.updated(id, BusSubscription(account, capacity))) -> IO.unit
        case None => None -> IO.raiseError[Unit](new IllegalStateException("Realtime bus closed"))
      }.flatten
    yield id
    Resource.make(register)(remove).map(id => Stream.repeatEval(take(id)).unNoneTerminate)

  private[realtime] def take(id: UUID): IO[Option[BusDelivery]] =
    Deferred[IO, Unit].flatMap { ready =>
      state.modify[IO[Option[BusDelivery]]] { all =>
        all.flatMap(_.get(id)) match
          case None => all -> IO.pure(None)
          case Some(sub) =>
            sub.items.headOption match
              case Some(first) =>
                all.map(_.updated(id, sub.pop)) -> IO.pure(Some(BusDelivery(sub.dropped, first)))
              case None =>
                val signal = sub.waiting.getOrElse(ready)
                all.map(_.updated(id, sub.await(signal))) -> (signal.get *> IO.defer(take(id)))
      }.flatten
    }

  private[realtime] def remove(id: UUID): IO[Unit] = IO.uncancelable { _ =>
    state.modify(s => s.map(_ - id) -> s.flatMap(_.get(id)).flatMap(_.waiting))
      .flatMap(_.traverse_(_.complete(()).void))
  }

  private[realtime] def close: IO[Unit] = IO.uncancelable { _ =>
    state.getAndSet(None).flatMap(_.toList.flatMap(_.values).traverse_(
      _.waiting.traverse_(_.complete(()).void)))
  }

private[realtime] object EventBus:
  private[realtime] def resource: Resource[IO, EventBus] =
    for
      refs <- Resource.eval(Ref.of[IO, Option[Map[UUID, BusSubscription]]](Some(Map.empty)))
      warnings <- Resource.eval(Queue.bounded[IO, (UUID, DroppedCount)](256))
      _ <- warnings.take.flatMap { case (id, n) =>
        IO.println(s"realtime subscription $id dropped $n")
      }.foreverM.background
      bus <- Resource.make(IO(new EventBus(refs, warnings)))(_.close)
    yield bus
