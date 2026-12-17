package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class PromoteRequest(to: AccountId)

object PromoteRequest:
  given Encoder[PromoteRequest] = deriveEncoder[PromoteRequest]
  given Decoder[PromoteRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[PromoteRequest])
  given Schema[PromoteRequest] = Schema.derived[PromoteRequest]
