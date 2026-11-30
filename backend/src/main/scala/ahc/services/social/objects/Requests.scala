package ahc.services.social.objects

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.social.objects.SocialTypes.{ChannelName, CircleId}
import ahc.shared.SharedTypes.IdempotencyKey
import io.circe.Codec
import sttp.tapir.Schema

final case class AcquaintRequest(to: AccountId, key: IdempotencyKey) derives Codec.AsObject, Schema // [FROZEN]
final case class PromoteRequest(to: AccountId) derives Codec.AsObject, Schema // [FROZEN]
final case class RespondRequest(from: AccountId, subject: InvitationSubject, accept: Boolean) derives Codec.AsObject, Schema // [FROZEN]
final case class OtherRequest(other: AccountId) derives Codec.AsObject, Schema // [FROZEN]

final case class CircleCreateRequest(name: ChannelName, key: IdempotencyKey) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleRespondRequest(circle: CircleId, accept: Boolean) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleRequest(circle: CircleId) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleRenameRequest(circle: CircleId, name: ChannelName) derives Codec.AsObject, Schema // [FROZEN]
final case class CircleOpennessRequest(circle: CircleId, openness: Openness) derives Codec.AsObject, Schema // [FROZEN]
