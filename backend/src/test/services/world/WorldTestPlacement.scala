package services.world

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.world.api.WorldRuntime
import services.world.objects.*
import services.world.utils.{Occupancy, TerrainGrid, Vision}

/** Place already admitted accounts on distinct, mutually visible tiles for interaction tests. */
private[services] object WorldTestPlacement:
  def cluster(world: WorldRuntime, accounts: List[AccountId]): IO[Location] =
    val ids = accounts.toSet
    val locks = ids.toList.sorted.traverse_(id => world.locks.hold(id))
    locks.use { _ =>
      world.art.read.flatMap { snapshot =>
        world.current.modify { case (state, pending) =>
          require(ids.nonEmpty && ids.size == accounts.size && ids.subsetOf(state.online.keySet),
            "Every participant must be in the world")
          val scene = snapshot.campus.scenes(state.online(accounts.head).state.scene)
          require(ids.forall(id => state.online(id).state.scene == scene.scene), "Mixed scenes")
          val occupied = (state.online -- ids).valuesIterator.flatMap(Occupancy.reserved).toSet ++
            pending.valuesIterator.flatten
          val available = scene.reachable.filter(t => !occupied.contains(Location(scene.scene, t)))
          val sorted = available.toVector.sortBy(tile =>
            (TerrainGrid.distance(scene.referenceTile, tile), tile.y, tile.x))
          val radius = math.min(world.rules.interactRadius, world.rules.circleRadius)
          val arrangement = sorted.iterator.map { center =>
            val nearby = TerrainGrid.flood(scene.grid, center, Some(math.ceil(radius).toInt))
              .intersect(available).filter(t => TerrainGrid.distance(center, t) <= radius)
              .toList.sortBy(t => (TerrainGrid.distance(center, t), t.y, t.x))
            nearby.foldLeft(List.empty[Tile]) { (group, tile) =>
              if group.size >= ids.size || !group.forall(t =>
                TerrainGrid.distance(t, tile) <= radius && Vision.clearRay(scene.grid, t, tile) &&
                  Vision.clearRay(scene.grid, tile, t)) then group
              else group :+ tile
            }
          }.find(_.size == ids.size).getOrElse(throw new IllegalArgumentException("No cluster available"))
          val moved = accounts.zip(arrangement).map { (id, tile) =>
            val before = state.online(id)
            val next = before.state.copy(position = OccupantPosition.Standing(tile), movement = MovementState())
            id -> before.copy(state = next, agent = before.agent.map(_.copy(inView = None, body = BodyState.Idle)))
          }
          ((state.copy(online = state.online ++ moved), pending), Location(scene.scene, arrangement.head))
        }
      }
    }
