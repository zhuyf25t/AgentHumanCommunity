package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, ConflictReason}
import services.world.objects.*
import services.world.utils.{AvatarProjection, Vitals, WorldEdit}

/** 一次读取版本、位置和已处理的序号。 */
final case class GetWalkProgressMessage(
  account: AccountId
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, WalkProgress]]:
  override def plan(connection: Connection): IO[Either[CommandError, WalkProgress]] =
    for
      edit <- WorldEdit.open(connection, world)
      state <- edit.view
      now <- WorldEdit.clock
    yield state.online.get(account).toRight(CommandError.Conflict(ConflictReason.NotInWorld)).map { avatar =>
      val self = AvatarProjection.self(account, Vitals.settle(avatar, now, world.rules))
      WalkProgress(state.revisions(account), self, avatar.state.movement.resolvedThrough)
    }
