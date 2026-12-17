package services.system.api

import cats.effect.{IO, Ref, Resource}
import cats.effect.std.Mutex
import services.system.api.KeyedLocks.Entry

/** One independent registry per lock domain. Waiters count as owners of the entry. */
final class KeyedLocks[K] private (
    entries: Ref[IO, Map[K, KeyedLocks.Entry]]
):

  private def register(key: K): IO[Mutex[IO]] =
    Mutex[IO].flatMap { candidate =>
      entries.modify { index =>
        val entry = index.getOrElse(key, Entry(candidate, 0L))
        (index.updated(key, entry.copy(users = entry.users + 1L)), entry.mutex)
      }
    }

  private def deregister(key: K): IO[Unit] =
    entries.update { index =>
      val entry = index(key)
      if entry.users == 1L then index.removed(key)
      else index.updated(key, entry.copy(users = entry.users - 1L))
    }

  def hold(key: K): Resource[IO, Unit] =
    Resource.make(register(key))(_ => deregister(key)).flatMap(_.lock)

object KeyedLocks:
  private[system] final case class Entry(mutex: Mutex[IO], users: Long)

  def create[K]: IO[KeyedLocks[K]] =
    Ref.of[IO, Map[K, Entry]](Map.empty).map(new KeyedLocks(_))
