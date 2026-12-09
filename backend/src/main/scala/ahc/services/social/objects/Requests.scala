package ahc.services.social.objects

import ahc.services.chat.objects.ChatTypes.MessageBody
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId, GroupId}
import ahc.shared.JsonConventions.given
import ahc.shared.SharedTypes.{IdempotencyKey, Timestamp}
import io.circe.Codec
import sttp.tapir.Schema

final case class MissedRequest(invitation: Invitation, expiredAt: Timestamp, senderVisible: Boolean) derives Codec.AsObject, Schema
final case class Requests(pending: List[Invitation], missed: List[MissedRequest], queued: Int) derives Codec.AsObject, Schema
final case class DismissMissedRequest(from: AccountId, subject: InvitationSubject) derives Codec.AsObject, Schema
final case class CircleInviteRequest(circle: CircleId, to: AccountId, key: IdempotencyKey) derives Codec.AsObject, Schema

// M6.2：opening 是可选的开场白，对方接受后自动成为私聊第一条（只增字段，原契约不变）。
final case class AcquaintRequest(to: AccountId, key: IdempotencyKey, opening: Option[MessageBody] = None) derives Codec.AsObject, Schema // [FROZEN]
final case class PromoteRequest(to: AccountId) derives Codec.AsObject, Schema // [FROZEN]
final case class RespondRequest(from: AccountId, subject: InvitationSubject, accept: Boolean) derives Codec.AsObject, Schema // [FROZEN]
final case class OtherRequest(other: AccountId) derives Codec.AsObject, Schema // [FROZEN]

final case class CircleCreateRequest(name: ChannelName, key: IdempotencyKey) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleRespondRequest(circle: CircleId, accept: Boolean) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleRequest(circle: CircleId) derives Codec.AsObject, Schema // [FROZEN]
final case class SaveAsGroupRequest(circle: CircleId, name: ChannelName) derives Codec.AsObject, Schema
final case class GroupRespondRequest(group: GroupId, accept: Boolean) derives Codec.AsObject, Schema
final case class GroupInviteRequest(group: GroupId, to: AccountId) derives Codec.AsObject, Schema
final case class GroupRequest(group: GroupId) derives Codec.AsObject, Schema
final case class CircleRenameRequest(circle: CircleId, name: ChannelName) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleOpennessRequest(circle: CircleId, openness: Openness) derives Codec.AsObject, Schema // [FROZEN]
