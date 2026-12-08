package ahc.services.world.objects

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.SharedTypes.{Mp, Timestamp}
import io.circe.Codec
import sttp.tapir.Schema

private[ahc] final case class Stride(from: Tile, to: Tile, arriveAt: Timestamp, through: Boolean)

/** 权威回滚点：处理完序号不超过 `seq` 的所有 Walk 后，角色停在 `tile`，没有排队的步子（066）。
  * `seq` 是生成回滚时服务器收到的最大 Walk 序号；客户端丢弃该序号及之前的预测，再在 `tile` 上重放之后发出的输入。
  */
private[ahc] final case class Rewind(tile: Tile, seq: Option[Long])

private[ahc] final case class AvatarState(
    tile: Tile, facing: Facing, mp: Mp, vitalsAt: Timestamp, lastFree: Tile,
    stride: Option[Stride] = None, queued: List[(Facing, Option[Long])] = Nil, path: List[Tile] = Nil,
    target: Option[Tile] = None, correction: Option[Rewind] = None, socialCooldownUntil: Option[Timestamp] = None,
    walkSeq: Option[Long] = None
):
  def route: Option[Route] = target.map(Route(_, path.size + stride.size))

private[ahc] enum WalkResult:
  case Accepted(self: SelfStatus)
  case Corrected(rewind: Rewind)

final case class RepelRequest(target: AccountId) derives Codec.AsObject, Schema
final case class TeleportRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]
final case class DelegationRequest(delegation: ActorKind) derives Codec.AsObject, Schema // [FROZEN]
final case class MoveToRequest(target: Tile) derives Codec.AsObject, Schema // [FROZEN]
