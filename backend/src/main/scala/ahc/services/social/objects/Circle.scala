package ahc.services.social.objects

import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.social.objects.SocialTypes.*
import ahc.services.world.objects.Tile
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.*
import io.circe.Codec
import io.circe.derivation.{ConfiguredCodec, ConfiguredEnumCodec}
import sttp.tapir.Schema

enum Openness derives ConfiguredEnumCodec: // [FROZEN]
  case Open, Closed

object Openness:
  given Schema[Openness] = Schema.derivedEnumeration[Openness].defaultStringBased

/** 圈的生命周期（README §2.5）。`Openness` 只存在于 `Settled` 中，不存在"Forming 但 Open"的非法状态。 */
enum CirclePhase derives ConfiguredCodec, Schema: // [FROZEN]
  case Proposed(expiresAt: Timestamp) // 已画出、等待第一位受邀者接受；成员只有创建者（虚线绿圈）
  case Forming(deadline: Timestamp)   // 至少一人接受；固定在原地凝固倒计时（实线绿圈）
  case Settled(openness: Openness)    // 凝固成功（黄圈，地标）
  case Dissolved

/** 圈。会话在 Proposed 时就已创建，因此 `conversation` 永远存在（collab/shared/decisions.md D-005）。 */
final case class Circle( // [FROZEN]
    id: CircleId,
    conversation: ConversationId,
    creator: AccountId,
    center: Tile,
    name: ChannelName,
    phase: CirclePhase,
    members: List[AccountId]
) derives Codec.AsObject, Schema
