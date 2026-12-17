package services.world.api

import cats.effect.IO
import services.system.api.{Connection, LiveCapable, NoRequestMessage}
import services.system.objects.CommandError
import services.world.objects.*

/** 查询公开场景元数据和规则。 */
final case class GetWorldInfoMessage()(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, WorldInfo]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, WorldInfo]] =
    world.pinArt(connection).map { snap =>
      val maps = snap.campus.scenes.values.toList.sortBy(_.scene.toString).map(_.meta)
      Right(WorldInfo(snap.release, maps, world.rules))
    }
