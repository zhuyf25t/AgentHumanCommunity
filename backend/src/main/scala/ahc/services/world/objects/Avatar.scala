package ahc.services.world.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.world.objects.WorldTypes.*
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.*
import io.circe.Codec
import io.circe.derivation.{ConfiguredCodec, ConfiguredEnumCodec}
import sttp.tapir.Schema

/** 角色此刻由谁操控（README §7.4）。HP 只存在于 Agent 分支：人类操控的角色在类型上无法携带可受伤的 HP。 */
enum Controller derives ConfiguredCodec, Schema: // [FROZEN]
  case Human
  case Agent(hp: Hp)

enum Facing derives ConfiguredEnumCodec: // [FROZEN]
  case N, E, S, W

object Facing:
  given Schema[Facing] = Schema.derivedEnumeration[Facing].defaultStringBased

final case class Route(target: Tile, remaining: Int) derives Codec.AsObject, Schema // [FROZEN]

/** 他人可见的角色形态。内部状态（路径、心跳、遭遇缓冲）不出现在这里。 */
final case class AvatarView(accountId: AccountId, tile: Tile, facing: Facing, controller: Controller) derives Codec.AsObject, Schema // [FROZEN]

/** 只有自己可见的状态。 */
final case class SelfStatus(avatar: AvatarView, mp: Mp, socialCooldownUntil: Option[Timestamp], route: Option[Route]) // [FROZEN]
    derives Codec.AsObject,
      Schema

/** `move-to` 的回执：Agent 据此决定何时再观察。 */
final case class MoveTicket(steps: Int, arriveAt: Timestamp) derives Codec.AsObject, Schema // [FROZEN]

/** Agent 移动途中进入过视野的人（README §2.4、§12.4）。 */
final case class Encounter(seq: EncounterSeq, accountId: AccountId, at: Tile, seenAt: Timestamp) // [FROZEN]
    derives Codec.AsObject,
      Schema
