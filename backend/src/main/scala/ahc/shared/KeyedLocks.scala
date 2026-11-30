package ahc.shared

import cats.effect.{IO, Ref, Resource}
import cats.effect.std.Mutex

private[ahc] final class KeyedLocks[K] private (entries: Ref[IO, Map[K, KeyedLocks.Entry]]):
  import KeyedLocks.Entry

  def withKey[A](key: K)(effect: IO[A]): IO[A] =
    Resource.make(retain(key))(_ => release(key)).use(_.lock.surround(effect))

  // Register before waiting. The entry stays alive until all holders and waiters have left.
  private def retain(key: K): IO[Mutex[IO]] =
    Mutex[IO].flatMap { fresh =>
      entries.modify { current =>
        val entry = current.getOrElse(key, Entry(fresh, 0))
        (current.updated(key, entry.copy(users = entry.users + 1)), entry.mutex)
      }
    }

  private def release(key: K): IO[Unit] =
    entries.update { current =>
      val entry = current(key)
      if entry.users == 1 then current - key
      else current.updated(key, entry.copy(users = entry.users - 1))
    }

  private[shared] def referenceCounts: IO[Map[K, Int]] =
    entries.get.map(_.view.mapValues(_.users).toMap)

private[ahc] object KeyedLocks:
  private final case class Entry(mutex: Mutex[IO], users: Int)

  def create[K]: IO[KeyedLocks[K]] =
    Ref.of[IO, Map[K, Entry]](Map.empty).map(new KeyedLocks(_))
