package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CircleRequest(circle: CircleId)

object CircleRequest:
  given Encoder[CircleRequest] = deriveEncoder[CircleRequest]
  given Decoder[CircleRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleRequest])
  given Schema[CircleRequest] = Schema.derived[CircleRequest]
