package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.Movement
import services.world.utils.WorldAction.*

/** 立即停止尚未走完的动作。 */
final case class StopWalkMessage(
  account: AccountId, expected: AvatarRevision, seq: WalkSeq
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    manualInput(connection, account, expected, seq) { (avatar, taken, grid, _) =>
      Movement.stop(avatar, taken, grid).copy(movement = MovementState(resolvedThrough = Some(seq)))
    }
