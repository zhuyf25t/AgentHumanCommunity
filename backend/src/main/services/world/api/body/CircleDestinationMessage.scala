package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.{Occupancy, PathFinder, TerrainGrid, WorldClock, WorldEdit}

/** 为受邀角色找可到达的圈内格。 */
final case class CircleDestinationMessage(account: AccountId, center: Location)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Option[Location]]]:
  override def plan(connection: Connection): IO[Either[CommandError, Option[Location]]] =
    for
      edit <- WorldEdit.open(connection, world)
      pair <- edit.withPending
    yield Right {
      val (state, pending) = pair
      for
        avatar <- state.online.get(account)
        if avatar.state.scene == center.scene && WorldClock.open(edit.snapshot, center.scene)
        scene <- edit.snapshot.campus.scenes.get(center.scene)
        origin = avatar.state.position.currentTile
        taken = Occupancy.taken(state, account, scene.scene, pending)
        radius = world.rules.circleRadius
        extent = math.ceil(radius).toLong
        xMin = math.max(0L, center.tile.x.toLong - extent).toInt
        xMax = math.min(scene.grid.width - 1L, center.tile.x.toLong + extent).toInt
        yMin = math.max(0L, center.tile.y.toLong - extent).toInt
        yMax = math.min(scene.grid.height - 1L, center.tile.y.toLong + extent).toInt
        candidates = for
          y <- yMin to yMax
          x <- xMin to xMax
          tile = Tile(x, y)
          if !taken.contains(tile) && TerrainGrid.distance(center.tile, tile) <= radius
          if TerrainGrid.walkable(scene.grid, tile)
        yield tile
        selected <- candidates.sortBy(t =>
          (TerrainGrid.distance(center.tile, t), TerrainGrid.distance(origin, t), t.y, t.x)
        ).find(t => PathFinder.acrossMap(scene.grid, origin, t).isDefined)
      yield Location(scene.scene, selected)
    }
