package services.world.api

import cats.effect.IO
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.Vision

/** 计算指定场景内可见格。 */
final case class GetVisibleTilesMessage(origin: Location)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Set[Tile]]]:
  override def plan(connection: Connection): IO[Either[CommandError, Set[Tile]]] =
    world.pinArt(connection).map { snapshot =>
      Right(snapshot.campus.scenes.get(origin.scene).fold(Set.empty[Tile])(scene =>
        Vision.visible(scene.grid, origin.tile, world.rules.visionRadius)))
    }
