package services.world.utils

import scala.annotation.tailrec
import services.world.objects.*

/** Pure checks shared by candidate validation, maintenance and admission. */
private[world] object CampusChecks:
  private[world] def scenes(campus: Campus, zone: ZoneId): Set[SceneId] =
    campus.scenes.iterator.collect { case (id, m) if m.zoneId == zone => id }.toSet

  private[world] def canOpen(campus: Campus, zone: Zone): Boolean =
    val expected = scenes(campus, zone.id)
    @tailrec
    def visit(todo: List[SceneId], seen: Set[SceneId]): Boolean = todo match
      case Nil => expected == seen
      case id :: tail if seen(id) => visit(tail, seen)
      case id :: tail =>
        campus.scenes.get(id) match
          case Some(m) if m.zoneId == zone.id && m.reachable.nonEmpty =>
            val next = m.grid.portals.valuesIterator.map(_.destination.scene).toList
            visit(next ::: tail, seen + id)
          case _ => false
    zone.capacity > 0 && visit(List(zone.outdoor), Set.empty)

  private[world] def validPortals(campus: Campus): Boolean =
    campus.scenes.valuesIterator.forall { source =>
      source.grid.portals.valuesIterator.forall { portal =>
        val tile = portal.entrance
        val target = portal.destination
        val adjacent = List(Tile(tile.x - 1, tile.y), Tile(tile.x + 1, tile.y),
          Tile(tile.x, tile.y - 1), Tile(tile.x, tile.y + 1))
        adjacent.exists(source.reachable) && target.scene != source.scene &&
          campus.scenes.get(target.scene).exists { destination =>
            destination.zoneId == source.zoneId &&
              TerrainGrid.walkable(destination.grid, target.tile) &&
              destination.reachable(target.tile)
          }
      }
    }

  /** Positions, lastFree and strides always belong to the avatar's current scene.
    * Reservations additionally protect transactions whose avatar has yet to appear.
    */
  private[world] def empty(
    scenes: Set[SceneId], state: WorldState, reservations: Iterable[Set[Location]]
  ): Boolean =
    !state.online.valuesIterator.exists(a => scenes(a.state.scene)) &&
      !reservations.iterator.exists(_.exists(p => scenes(p.scene))) &&
      !state.landmarks.valuesIterator.exists {
        case CircleLandmark.Seekable(center) => scenes(center.scene)
        case CircleLandmark.AnchorOnly(center) => scenes(center.scene)
      }
