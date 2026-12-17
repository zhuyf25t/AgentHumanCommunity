package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CircleRespondRequest(circle: CircleId, accept: Boolean)

object CircleRespondRequest:
  given Encoder[CircleRespondRequest] = deriveEncoder[CircleRespondRequest]
  given Decoder[CircleRespondRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleRespondRequest])
  given Schema[CircleRespondRequest] = Schema.derived[CircleRespondRequest]
