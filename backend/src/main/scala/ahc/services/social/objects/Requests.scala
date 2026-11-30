package ahc.services.social.objects

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.shared.SharedTypes.IdempotencyKey
import io.circe.Codec
import sttp.tapir.Schema

final case class AcquaintRequest(to: AccountId, key: IdempotencyKey) derives Codec.AsObject, Schema // [FROZEN]
final case class PromoteRequest(to: AccountId) derives Codec.AsObject, Schema // [FROZEN]
final case class RespondRequest(from: AccountId, subject: InvitationSubject, accept: Boolean) derives Codec.AsObject, Schema // [FROZEN]
final case class OtherRequest(other: AccountId) derives Codec.AsObject, Schema // [FROZEN]
