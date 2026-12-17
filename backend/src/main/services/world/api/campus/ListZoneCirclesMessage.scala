package services.world.api

import cats.effect.IO
import cats.syntax.all.*
import services.social.objects.CircleId
import services.social.tables.CircleTable
import services.system.api.{APIMessage, Connection}
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason}
import services.world.objects.*
import services.world.utils.CampusChecks

/** A short read in the maintenance queue. Never pass its connection to per-circle writes. */
private[world] final case class ListZoneCirclesMessage(
  zone: ZoneId, expected: ArtSnapshot, requirePaused: Boolean = false
)(using world: WorldRuntime) extends APIMessage[Either[CommandError, List[CircleId]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[CircleId]]] =
    val stale = CommandError.Conflict(ConflictReason.MaintenanceRequired)
    world.art.pin(connection).flatMap { snapshot =>
      if !(snapshot eq expected) then IO.pure(Left(stale))
      else
        val scenes = CampusChecks.scenes(snapshot.campus, zone).toList.sortBy(_.toString)
        for
          invalid <- if requirePaused then
            scenes.existsM(scene => CircleTable.unpausedInScene(connection, scene))
          else IO.pure(false)
          ids <- scenes.traverse(scene => CircleTable.inScene(connection, scene).map(_.map(_.id)))
        yield Either.cond(!invalid, ids.flatten.distinct.sortBy(_.toString), stale)
    }
