package services.world.api

import cats.effect.IO
import services.identity.objects.AccountId
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError
import services.world.objects.*
import services.world.utils.Movement
import services.world.utils.WorldAction.*

/** 接收一个方向，等落地再确认。 */
final case class WalkMessage(
  account: AccountId, expected: WorldRevision, input: WalkInput
)(using world: WorldRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    manualInput(connection, account, expected, input.seq) { (avatar, taken, grid, now) =>
      Movement.walk(avatar, input, now, taken, grid, world.rules)
    }
