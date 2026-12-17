package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.{Schema}

final case class CircleInviteRequest(
  circle: CircleId,
  to: AccountId,
  key: IdempotencyKey
)

object CircleInviteRequest:
  given Encoder[CircleInviteRequest] = deriveEncoder[CircleInviteRequest]
  given Decoder[CircleInviteRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleInviteRequest])
  given Schema[CircleInviteRequest] = Schema.derived[CircleInviteRequest]
