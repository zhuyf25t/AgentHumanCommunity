package ahc.services.world.objects

import ahc.shared.SharedTypes.{Mp, Timestamp}
import io.circe.Codec
import sttp.tapir.Schema

final case class AvatarState(pos: Pos, mp: Mp, vitalsAt: Timestamp, allowance: MoveAllowance) // [FROZEN]

enum StepResult: // [FROZEN]
  case Moved(self: SelfStatus)
  case Corrected(pos: Pos)

final case class TeleportRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]
