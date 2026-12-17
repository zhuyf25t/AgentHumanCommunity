package services.world.api

import cats.effect.IO
import services.system.api.{Connection, LiveCapable, NoRequestMessage}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.{AvatarProjection, Vitals, WorldEdit}

/** 取得一份在场角色快照。 */
final case class GetAvatarsMessage()(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, List[AvatarView]]] with LiveCapable:
  override def plan(connection: Connection): IO[Either[CommandError, List[AvatarView]]] =
    for
      edit <- WorldEdit.open(connection, world)
      state <- edit.view
      at <- WorldEdit.clock
    yield Right(state.online.toList.sortBy(_._1).map { (id, avatar) =>
      AvatarProjection.publicView(id, Vitals.settle(avatar, at, world.rules))
    })
