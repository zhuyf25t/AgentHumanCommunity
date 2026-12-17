package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{MessageBody}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.{Schema}

final case class AcquaintRequest(
  to: AccountId,
  key: IdempotencyKey,
  opening: Option[MessageBody]
)

object AcquaintRequest:
  given Encoder[AcquaintRequest] =
    JsonConventions.omitAbsentFields(deriveEncoder[AcquaintRequest])
  given Decoder[AcquaintRequest] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[AcquaintRequest]))
  given Schema[AcquaintRequest] = Schema.derived[AcquaintRequest]
