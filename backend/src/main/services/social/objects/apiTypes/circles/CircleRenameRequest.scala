package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CircleRenameRequest(circle: CircleId, name: ChannelName)

object CircleRenameRequest:
  given Encoder[CircleRenameRequest] = deriveEncoder[CircleRenameRequest]
  given Decoder[CircleRenameRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleRenameRequest])
  given Schema[CircleRenameRequest] = Schema.derived[CircleRenameRequest]
