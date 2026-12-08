package ahc.services.social.objects

import ahc.services.chat.objects.ChatTypes.*
import ahc.services.identity.objects.IdentityTypes.*
import ahc.services.social.objects.SocialTypes.*
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.*
import io.circe.Codec
import io.circe.derivation.ConfiguredCodec
import sttp.tapir.Schema

enum FriendTier derives ConfiguredCodec, Schema: // [FROZEN]
  case Temporary(expiresAt: Timestamp) // 最后一条消息后 tempFriendTtlHours 小时过期
  case Permanent

final case class PromoteProgress(mine: Int, theirs: Int, needed: Int) derives Codec.AsObject, Schema

/** 好友关系，以查看者为视角。 */
final case class Friendship(other: AccountId, conversation: ConversationId, tier: FriendTier, progress: Option[PromoteProgress]) // [FROZEN]
    derives Codec.AsObject,
      Schema

enum GroupPhase derives ConfiguredCodec, Schema:
  case Voting(deadline: Timestamp, needed: Int)
  case Active
  /** 退到 2 人及以下自动解散：剩下的人只能读历史，可以各自删除记录（= 退出）。 */
  case Dissolved

/** 永久群：由 Settled 圈结成，不依赖地理位置。 */
final case class Group( // [FROZEN]
    id: GroupId,
    conversation: ConversationId,
    name: ChannelName,
    owner: AccountId,
    members: List[AccountId],
    phase: GroupPhase
) derives Codec.AsObject, Schema

/** 邀请的主题。四种邀请的生命周期完全相同（发出 → 等待 → 接受/拒绝/过期），只有主题不同。 */
enum InvitationSubject derives ConfiguredCodec, Schema: // [FROZEN]
  case ToCircle(circle: CircleId)
  case ToGroup(group: GroupId)
  case Acquaint // 搭话：成为临时好友
  case Promote  // 临时好友 → 永久好友

/** 邀请没有 ID：自然键 (from, to, subject) 唯一确定。收到的与发出的用同一个类型。 */
final case class Invitation(from: AccountId, to: AccountId, subject: InvitationSubject, expiresAt: Option[Timestamp]) // [FROZEN]
    derives Codec.AsObject,
      Schema

/** "我的社交关系"一次取全：左栏、右栏、邀请角标。 */
final case class Relations( // [FROZEN]
    friends: List[Friendship],
    circles: List[Circle],
    groups: List[Group],
    incoming: List[Invitation],
    outgoing: List[Invitation],
    blocked: List[AccountId]
) derives Codec.AsObject, Schema
