package ahc.services.world.objects

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.SharedTypes.{Mp, Timestamp}
import io.circe.Codec
import sttp.tapir.Schema

private[ahc] final case class Stride(from: Tile, to: Tile, arriveAt: Timestamp, through: Boolean)

private[ahc] final case class AvatarState(
    tile: Tile, facing: Facing, mp: Mp, vitalsAt: Timestamp, lastFree: Tile,
    stride: Option[Stride] = None, queued: Option[Facing] = None, path: List[Tile] = Nil,
    target: Option[Tile] = None, correction: Option[Tile] = None, socialCooldownUntil: Option[Timestamp] = None
):
  def route: Option[Route] = target.map(Route(_, path.size + stride.size))

private[ahc] enum WalkResult:
  case Accepted(self: SelfStatus)
  case Corrected(tile: Tile)

final case class RepelRequest(target: AccountId) derives Codec.AsObject, Schema
final case class TeleportRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]
final case class DelegationRequest(delegation: ActorKind) derives Codec.AsObject, Schema // [FROZEN]
final case class MoveToRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]
