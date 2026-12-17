package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CircleOpennessRequest(circle: CircleId, openness: Openness)

object CircleOpennessRequest:
  given Encoder[CircleOpennessRequest] = deriveEncoder[CircleOpennessRequest]
  given Decoder[CircleOpennessRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleOpennessRequest])
  given Schema[CircleOpennessRequest] = Schema.derived[CircleOpennessRequest]
