package ahc.services.realtime

import ahc.Load
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.api.{BusItem, EventBus}
import ahc.services.realtime.objects.Event
import ahc.services.world.objects.WorldEvent
import cats.effect.{Deferred, IO, Resource}
import cats.syntax.all.*
import fs2.Stream
import munit.CatsEffectSuite

import java.util.UUID
import scala.concurrent.duration.*

class EventBusSpec extends CatsEffectSuite:
  private val alice = account(1)
  private val bob = account(2)
  private val aliceAudience = Set(alice)

  private def account(id: Int): AccountId = AccountId(new UUID(0L, id.toLong))
  private def event(id: Int): Event = Event.World(WorldEvent.ControlChanged(account(id), None))

  private def through[A](stream: Stream[IO, A], marker: A): IO[Vector[A]] =
    stream.takeThrough(_ != marker).compile.toVector.timeout(5.seconds)

  test("E1 every matching subscription and the all stream receive the event") {
    EventBus.live.use { bus =>
      (bus.subscribe(alice), bus.subscribe(alice), bus.subscribe(bob), bus.subscribeAll()).tupled.use {
        (first, second, other, all) =>
          val sent = event(10)
          val marker = event(11)
          val markerAudience = Set(alice, bob)
          val allMarker: BusItem = BusItem.Domain(markerAudience, marker)
          for
            _ <- bus.publish(aliceAudience, sent)
            _ <- bus.selfChanged(alice)
            _ <- bus.publish(markerAudience, marker)
            firstItems <- through(first, marker)
            secondItems <- through(second, marker)
            otherItems <- through(other, marker)
            allItems <- through(all, allMarker)
          yield
            assertEquals(firstItems, Vector(sent, marker))
            assertEquals(secondItems, Vector(sent, marker))
            assertEquals(otherItems, Vector(marker))
            assertEquals(allItems, Vector(BusItem.Domain(aliceAudience, sent), BusItem.SelfChanged(alice), allMarker))
      }
    }
  }

  test("E2 300 publishes finish within the limits and a slow subscriber keeps the newest 256".tag(Load)) {
    EventBus.live.use { bus =>
      bus.subscribe(alice, capacity = 256).use { received =>
        val events = (1 to 300).toVector.map(event)
        val publish = events.traverse { item =>
          for
            start <- IO.monotonic
            _ <- bus.publish(aliceAudience, item)
            end <- IO.monotonic
          yield end - start
        }
        val timed = for
          start <- IO.monotonic
          latencies <- publish
          end <- IO.monotonic
        yield (latencies.max, end - start)
        for
          duration <- timed.timeout(1.second)
          (slowest, total) = duration
          maxMs = slowest.toNanos / 1000000.0
          totalMs = total.toNanos / 1000000.0
          _ <- IO.println(f"E2 publish timing count=300 max_ms=$maxMs%.3f total_ms=$totalMs%.3f")
          _ <- IO {
            assert(slowest < 50.millis, s"slowest publish took $slowest")
            assert(total < 1.second, s"300 publishes took $total")
          }
          retained <- received.take(256).compile.toVector.timeout(5.seconds)
          count <- bus.dropped
        yield
          assertEquals(retained, events.drop(44))
          assertEquals(count, 44L)
      }
    }
  }

  test("E3 one publisher preserves the order of 1,000 events for both streams") {
    EventBus.live.use { bus =>
      (bus.subscribeAll(), bus.subscribe(alice, capacity = 1000)).tupled.use { (all, personal) =>
        val events = (1 to 1000).toVector.map(event)
        val publish = events.traverse_(bus.publish(aliceAudience, _))
        val read = (all.take(1000).compile.toVector, personal.take(1000).compile.toVector).parTupled
        for
          result <- (publish, read).parTupled.timeout(5.seconds)
          count <- bus.dropped
        yield
          val (_, (allItems, personalItems)) = result
          assertEquals(allItems, events.map(BusItem.Domain(aliceAudience, _)))
          assertEquals(personalItems, events)
          assertEquals(count, 0L)
      }
    }
  }

  test("Concurrent publications agree across streams and count each eviction once") {
    EventBus.live.use { bus =>
      (bus.subscribeAll(), bus.subscribe(alice, capacity = 500)).tupled.use { (all, personal) =>
        val first = (1 to 400).toVector.map(event)
        val second = (401 to 800).toVector.map(event)
        val firstItems = first.toSet
        for
          _ <- (first.traverse_(bus.publish(aliceAudience, _)), second.traverse_(bus.publish(aliceAudience, _)))
            .parTupled.timeout(5.seconds)
          allItems <- all.collect { case BusItem.Domain(_, item) => item }.take(800).compile.toVector.timeout(5.seconds)
          personalItems <- personal.take(500).compile.toVector.timeout(5.seconds)
          count <- bus.dropped
        yield
          assertEquals(allItems.filter(firstItems), first)
          assertEquals(allItems.filterNot(firstItems), second)
          assertEquals(personalItems, allItems.takeRight(500))
          assertEquals(count, 300L)
      }
    }
  }

  test("E4 canceling a subscriber removes its buffer before 10,000 more publications") {
    EventBus.live.use { bus =>
      for
        opened <- Deferred[IO, Stream[IO, Event]]
        subscription = bus.subscribe(alice, capacity = 1).use { stream =>
          bus.publish(aliceAudience, event(10)) *> bus.publish(aliceAudience, event(11)) *>
            opened.complete(stream) *> IO.never[Unit]
        }
        stream <- Resource.make(subscription.start)(_.cancel).use(_ => opened.get.timeout(5.seconds))
        before <- bus.dropped
        _ <- bus.publish(aliceAudience, event(12)).replicateA_(10000).timeout(5.seconds)
        after <- bus.dropped
        released <- stream.compile.toVector.timeout(5.seconds)
      yield
        assertEquals(before, 1L)
        assertEquals(after, before)
        assertEquals(released, Vector.empty[Event])
    }
  }

  test("E5 noop ignores publications and its streams end without items") {
    val bus = EventBus.noop
    val check = for
      _ <- bus.publish(aliceAudience, event(10))
      _ <- bus.selfChanged(alice)
      all <- bus.subscribeAll().use(_.compile.toVector)
      personal <- bus.subscribe(alice).use(_.compile.toVector)
      count <- bus.dropped
    yield
      assertEquals(all, Vector.empty[BusItem])
      assertEquals(personal, Vector.empty[Event])
      assertEquals(count, 0L)
    check.timeout(5.seconds)
  }
