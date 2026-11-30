package ahc.shared

import cats.effect.{Deferred, IO, Ref, Resource}
import cats.syntax.all.*
import munit.CatsEffectSuite
import scala.concurrent.duration.*

class KeyedLocksSpec extends CatsEffectSuite:
  private def running[A](effect: IO[A]) = Resource.make(effect.start)(_.cancel)

  // Observe actual registration, so cancellation is tested while the fiber is waiting.
  private def awaitUsers(locks: KeyedLocks[Int], key: Int, expected: Int): IO[Unit] =
    locks.referenceCounts.flatMap { counts =>
      if counts.getOrElse(key, 0) == expected then IO.unit
      else IO.cede *> awaitUsers(locks, key, expected)
    }

  test("C6: 50 different keys can be held together and their entries are reclaimed") {
    (for
      locks <- KeyedLocks.create[Int]
      entered <- List.fill(50)(Deferred[IO, Unit]).sequence
      release <- Deferred[IO, Unit]
      workers = entered.zipWithIndex.parTraverse_ { (signal, key) =>
        locks.withKey(key)(signal.complete(()) *> release.get)
      }
      _ <- running(workers).use { fiber =>
        for
          _ <- entered.traverse_(_.get)
          during <- locks.referenceCounts
          _ <- release.complete(())
          _ <- fiber.joinWithNever
          after <- locks.referenceCounts
        yield
          assertEquals(during, (0 until 50).map(_ -> 1).toMap)
          assertEquals(after, Map.empty[Int, Int])
      }
    yield ()).timeout(5.seconds)
  }

  test("same-key waiters stay serialized across cancellation of a waiter and the holder") {
    (for
      locks <- KeyedLocks.create[Int]
      held <- Deferred[IO, Unit]
      unexpected <- Ref.of[IO, Boolean](false)
      nextEntered <- Deferred[IO, Unit]
      releaseNext <- Deferred[IO, Unit]
      participants = for
        holder <- running(locks.withKey(1)(held.complete(()) *> IO.never[Unit]))
        _ <- Resource.eval(held.get)
        waiter <- running(locks.withKey(1)(unexpected.set(true)))
        _ <- Resource.eval(awaitUsers(locks, 1, 2))
        next <- running(locks.withKey(1)(nextEntered.complete(()) *> releaseNext.get))
      yield (holder, waiter, next)
      _ <- participants.use { (holder, waiter, next) =>
        for
          _ <- awaitUsers(locks, 1, 3)
          _ <- waiter.cancel
          during <- locks.referenceCounts
          early <- nextEntered.tryGet
          _ <- holder.cancel
          _ <- nextEntered.get
          remaining <- locks.referenceCounts
          _ <- releaseNext.complete(())
          _ <- next.joinWithNever
          didRun <- unexpected.get
          after <- locks.referenceCounts
        yield
          assertEquals(during, Map(1 -> 2))
          assertEquals(early, None)
          assertEquals(remaining, Map(1 -> 1))
          assert(!didRun)
          assertEquals(after, Map.empty[Int, Int])
      }
    yield ()).timeout(5.seconds)
  }

  test("a failed holder hands its key to a waiting operation and the entry is reclaimed") {
    val failure = new IllegalStateException("expected failure")
    (for
      locks <- KeyedLocks.create[Int]
      held <- Deferred[IO, Unit]
      failNow <- Deferred[IO, Unit]
      failing = locks.withKey(7)(held.complete(()) *> failNow.get *> IO.raiseError[Unit](failure))
      _ <- running(failing.attempt).use { first =>
        held.get *> running(locks.withKey(7)(IO.pure(42))).use { second =>
          for
            _ <- awaitUsers(locks, 7, 2)
            _ <- failNow.complete(())
            result <- first.joinWithNever
            value <- second.joinWithNever
            after <- locks.referenceCounts
          yield
            assert(result == Left(failure))
            assertEquals(value, 42)
            assertEquals(after, Map.empty[Int, Int])
        }
      }
    yield ()).timeout(5.seconds)
  }
