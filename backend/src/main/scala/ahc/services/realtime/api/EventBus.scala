package ahc.services.realtime.api

import ahc.services.chat.api.ChatEvents
import ahc.services.chat.objects.{ChatEvent, Message}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.objects.Event
import ahc.services.social.api.SocialEvents
import ahc.services.social.objects.SocialEvent
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.Queue
import cats.syntax.all.*
import fs2.Stream
import org.slf4j.LoggerFactory

import java.util.concurrent.atomic.AtomicBoolean
import scala.concurrent.duration.*

/** 总线上流动的内部条目；不进任何契约。 */
enum BusItem: // [FROZEN]
  case Domain(audience: Set[AccountId], event: Event)
  case SelfChanged(account: AccountId)

trait EventBus: // [FROZEN]
  def publish(audience: Set[AccountId], event: Event): IO[Unit]
  def selfChanged(account: AccountId): IO[Unit]
  def subscribeAll(capacity: Int = 4096): Resource[IO, Stream[IO, BusItem]]
  def subscribe(account: AccountId, capacity: Int = 256): Resource[IO, Stream[IO, Event]]
  def dropped: IO[Long]

object EventBus: // [FROZEN]
  private lazy val logger = LoggerFactory.getLogger(classOf[EventBus])
  private val warningInterval = 10.seconds

  def live: Resource[IO, EventBus] =
    for
      state <- Resource.eval(Ref.of[IO, State](State()))
      warnings <- Resource.eval(Queue.dropping[IO, IO[Unit]](256))
      _ <- Resource.make(Stream.fromQueueUnterminated(warnings).evalMap(identity).compile.drain.start)(_.cancel)
      bus <- Resource.make(IO(new Live(state, warnings)))(_.close)
    yield bus

  val noop: EventBus = new EventBus:
    def publish(audience: Set[AccountId], event: Event): IO[Unit] = IO.unit
    def selfChanged(account: AccountId): IO[Unit] = IO.unit
    def subscribeAll(capacity: Int): Resource[IO, Stream[IO, BusItem]] = Resource.pure(Stream.empty)
    def subscribe(account: AccountId, capacity: Int): Resource[IO, Stream[IO, Event]] = Resource.pure(Stream.empty)
    def dropped: IO[Long] = IO.pure(0L)

  def social(bus: EventBus): SocialEvents =
    if bus eq noop then SocialEvents.noop
    else new SocialEvents:
      def publish(audience: Set[AccountId], event: SocialEvent): IO[Unit] = bus.publish(audience, Event.Social(event))
      def selfChanged(account: AccountId): IO[Unit] = bus.selfChanged(account)

  def chat(bus: EventBus): ChatEvents =
    if bus eq noop then ChatEvents.noop
    else new ChatEvents:
      def posted(message: Message, audience: List[AccountId]): IO[Unit] =
        bus.publish(audience.toSet, Event.Chat(ChatEvent.Posted(message, audience)))

  private final case class Subscription(account: Option[AccountId], capacity: Int,
                                        items: Vector[BusItem] = Vector.empty,
                                        waiting: Option[Deferred[IO, Unit]] = None,
                                        dropped: Long = 0L, lastWarning: Option[FiniteDuration] = None):
    def accepts(item: BusItem): Boolean = account.forall { id =>
      item match
        case BusItem.Domain(audience, _) => audience.contains(id)
        case BusItem.SelfChanged(_) => false
    }

  private final case class State(nextId: Long = 0L, subscriptions: Map[Long, Subscription] = Map.empty,
                                 dropped: Long = 0L, closed: Boolean = false)

  private final case class Publication(wakeups: List[Deferred[IO, Unit]], warnings: List[(Long, Long)])
  private val emptyPublication = Some(Publication(Nil, Nil))

  private def logWarning(message: String): IO[Unit] = IO.blocking(logger.warn(message)).attempt.void

  private final class Live(state: Ref[IO, State], warnings: Queue[IO, IO[Unit]]) extends EventBus:
    private val warnedAfterClose = new AtomicBoolean(false)

    def publish(audience: Set[AccountId], event: Event): IO[Unit] = enqueue(BusItem.Domain(audience, event))
    def selfChanged(account: AccountId): IO[Unit] = enqueue(BusItem.SelfChanged(account))
    def dropped: IO[Long] = state.get.map(_.dropped)

    def subscribeAll(capacity: Int): Resource[IO, Stream[IO, BusItem]] = listen(None, capacity)

    def subscribe(account: AccountId, capacity: Int): Resource[IO, Stream[IO, Event]] =
      listen(Some(account), capacity).map(_.collect { case BusItem.Domain(_, event) => event })

    private def listen(account: Option[AccountId], capacity: Int): Resource[IO, Stream[IO, BusItem]] =
      val register = IO(require(capacity > 0, "EventBus capacity must be positive")) *>
        state.modify { current =>
          val id = current.nextId
          if current.closed then (current, id)
          else (current.copy(nextId = id + 1, subscriptions = current.subscriptions.updated(id, Subscription(account, capacity))), id)
        }
      Resource.make(register)(unsubscribe).map(id => Stream.repeatEval(take(id)).unNoneTerminate)

    private def take(id: Long): IO[Option[BusItem]] =
      Deferred[IO, Unit].flatMap { candidate =>
        state.modify[IO[Option[BusItem]]] { current =>
          current.subscriptions.get(id) match
            case None => (current, IO.pure(None))
            case Some(sub) if sub.items.nonEmpty =>
              val next = current.subscriptions.updated(id, sub.copy(items = sub.items.tail))
              (current.copy(subscriptions = next), IO.pure(Some(sub.items.head)))
            case Some(sub) =>
              // Readers share the signal for this empty buffer, even if an earlier wait was canceled.
              val signal = sub.waiting.getOrElse(candidate)
              val next = if sub.waiting.isDefined then current
                else current.copy(subscriptions = current.subscriptions.updated(id, sub.copy(waiting = Some(signal))))
              (next, signal.get *> take(id))
        }.flatten
      }

    private def unsubscribe(id: Long): IO[Unit] =
      state.modify { current =>
        val signal = current.subscriptions.get(id).flatMap(_.waiting)
        (current.copy(subscriptions = current.subscriptions - id), signal)
      }.flatMap(_.traverse_(_.complete(())))

    def close: IO[Unit] =
      state.modify { current =>
        val signals = current.subscriptions.valuesIterator.flatMap(_.waiting).toList
        (current.copy(closed = true, subscriptions = Map.empty), signals)
      }.flatMap(_.traverse_(_.complete(())))

    private def enqueue(item: BusItem): IO[Unit] =
      // A committed enqueue must wake its readers even if the publishing fiber is canceled.
      IO.uncancelable { _ =>
        IO.monotonic.flatMap { now =>
          state.modify { current =>
            if current.closed then (current, None)
            else if current.subscriptions.isEmpty then (current, emptyPublication)
            else append(current, item, now)
          }.flatMap {
            case Some(publication) =>
              publication.wakeups.traverse_(_.complete(())) *>
                publication.warnings.traverse_ { (id, count) =>
                  warnings.tryOffer(logWarning(s"EventBus subscriber $id dropped its oldest item ($count dropped so far)")).void
                }
            case None =>
              // The Resource has stopped its logging worker. Report the first late publication in the background.
              IO(warnedAfterClose.compareAndSet(false, true)).flatMap { first =>
                logWarning("EventBus discarded a publication after shutdown").start.void.whenA(first)
              }
          }
        }
      }.handleErrorWith { error =>
        warnings.tryOffer(logWarning("EventBus publication failed (" + error.getClass.getSimpleName + ")")).attempt.void
      }

    // Enqueue, eviction, both counts and the warning reservation are one atomic update.
    private def append(current: State, item: BusItem, now: FiniteDuration): (State, Option[Publication]) =
      var subscriptions = current.subscriptions
      var dropped = current.dropped
      var wakeups = List.empty[Deferred[IO, Unit]]
      var notices = List.empty[(Long, Long)]
      current.subscriptions.foreach { (id, sub) =>
        if sub.accepts(item) then
          val full = sub.items.size == sub.capacity
          val items = (if full then sub.items.tail else sub.items) :+ item
          val count = sub.dropped + (if full then 1L else 0L)
          val warn = full && sub.lastWarning.forall(last => now - last >= warningInterval)
          if full then dropped += 1
          if warn then notices = (id, count) :: notices
          sub.waiting.foreach(signal => wakeups = signal :: wakeups)
          subscriptions = subscriptions.updated(id, sub.copy(items = items, waiting = None, dropped = count,
            lastWarning = if warn then Some(now) else sub.lastWarning))
      }
      (current.copy(subscriptions = subscriptions, dropped = dropped), Some(Publication(wakeups, notices)))
