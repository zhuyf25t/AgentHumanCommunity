package services.world.api

import cats.effect.{Clock, IO}
import cats.syntax.all.*
import services.system.api.{APIMessage, Connection}
import services.system.objects.{ArtSnapshot, CommandError, ConflictReason, Timestamp}
import services.world.objects.*
import services.world.utils.CampusChecks

/** Compare a verified candidate to the pinned base. Only ArtRuntime publishes it. */
final case class ReloadCampusMessage(base: ArtSnapshot, candidate: Campus)
    (using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Map[ZoneId, ZoneStatus]]]:

  private lazy val incoming = candidate.zones.map(z => z.id -> z).toMap
  private lazy val touched = base.campus.zones.filter(z =>
    !incoming.get(z.id).exists(n => unchanged(z, n)))

  /** ArtRuntime persists these original owners with the new release, including removed rooms. */
  lazy val touchedScenes: Map[SceneId, ZoneId] =
    touched.flatMap(z => maps(base.campus, z.id).keysIterator.map(_ -> z.id)).toMap

  override def plan(connection: Connection): IO[Either[CommandError, Map[ZoneId, ZoneStatus]]] =
    (world.current.get, Clock[IO].realTimeInstant).mapN { case ((state, reserved), now) =>
      val unsafeNew = candidate.zones.exists { zone =>
        !base.status.contains(zone.id) && zone.initiallyOpen &&
          maps(candidate, zone.id).keysIterator.exists(base.campus.scenes.contains)
      }
      val unsafeChange = touched.exists(z => !allowed(z, incoming.get(z.id)))
      if unsafeChange || unsafeNew ||
          !CampusChecks.empty(touchedScenes.keySet, state, reserved.values) then
        Left(CommandError.Conflict(ConflictReason.MaintenanceRequired))
      else
        Right(candidate.zones.map { zone =>
          val initial = if zone.initiallyOpen then ZoneStatus.Open
                        else ZoneStatus.Closed(Timestamp.fromInstant(now))
          zone.id -> base.status.getOrElse(zone.id, initial)
        }.toMap)
    }

  private def maps(c: Campus, z: ZoneId): Map[SceneId, LoadedMap] =
    c.scenes.filter { case (_, m) => m.zoneId == z }

  private def unchanged(before: Zone, after: Zone): Boolean =
    val a = maps(base.campus, before.id)
    val b = maps(candidate, after.id)
    before.id == after.id && before.outdoor == after.outdoor &&
      before.capacity == after.capacity && a.keySet == b.keySet &&
      a.forall { case (id, x) =>
        b.get(id).exists(y =>
          x.grid == y.grid && x.referenceTile == y.referenceTile &&
          x.tileSizePx == y.tileSizePx && x.reachable == y.reachable)
      }

  private def allowed(z: Zone, next: Option[Zone]): Boolean =
    next.exists(n => unchanged(z, n)) ||
      base.status.get(z.id).exists {
        case ZoneStatus.Closed(_) => true
        case _ => false
      }
