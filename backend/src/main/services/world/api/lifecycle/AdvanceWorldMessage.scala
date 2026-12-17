package services.world.api

import cats.effect.IO
import cats.syntax.all.*
import services.system.api.{Connection, LiveCapable, NoRequestMessage}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.{WorldClock, WorldEdit}

/** 每 100 毫秒按到期顺序推进世界。 */
final case class AdvanceWorldMessage()(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, Unit]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    for
      snapshot <- world.pinArt(connection)
      _ <- connection.afterCommit {
        WorldEdit.clock.flatMap { now =>
          world.current.modify { case (current, pending) =>
            val (next, notices, refresh) = WorldClock.tick(current, pending, snapshot, now, world.rules)
            ((next, pending), (notices, refresh))
          }.flatMap { (notices, refresh) =>
            notices.traverse_(world.events.offer) *>
              refresh.toList.sorted.traverse_(id => world.refreshQueue.tryOffer(id).void)
          }
        }
      }
    yield Right(())
