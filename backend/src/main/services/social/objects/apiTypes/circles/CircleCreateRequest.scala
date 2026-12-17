package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.{Schema}

final case class CircleCreateRequest(name: ChannelName, key: IdempotencyKey)

object CircleCreateRequest:
  given Encoder[CircleCreateRequest] = deriveEncoder[CircleCreateRequest]
  given Decoder[CircleCreateRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleCreateRequest])
  given Schema[CircleCreateRequest] = Schema.derived[CircleCreateRequest]
