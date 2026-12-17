package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class OtherRequest(other: AccountId)

object OtherRequest:
  given Encoder[OtherRequest] = deriveEncoder[OtherRequest]
  given Decoder[OtherRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[OtherRequest])
  given Schema[OtherRequest] = Schema.derived[OtherRequest]
