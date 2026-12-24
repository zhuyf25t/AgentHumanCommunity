package services.social.objects

import io.circe.derivation.ConfiguredDecoder
import io.circe.generic.semiauto.deriveEncoder
import io.circe.{Decoder, Encoder}
import services.identity.objects.AccountId
import services.system.objects.JsonConventions.given
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.{Schema}

final case class AcquaintRequest(to: AccountId, key: IdempotencyKey)

object AcquaintRequest:
  given Encoder[AcquaintRequest] = deriveEncoder[AcquaintRequest]
  given Decoder[AcquaintRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[AcquaintRequest])
  given Schema[AcquaintRequest] = Schema.derived[AcquaintRequest]
