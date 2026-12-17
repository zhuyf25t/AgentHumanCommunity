package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class MissedRequest(
  invitation: Invitation,
  expiredAt: Timestamp,
  senderVisible: Boolean
)

object MissedRequest:
  given Encoder[MissedRequest] = deriveEncoder[MissedRequest]
  given Decoder[MissedRequest] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[MissedRequest])
  given Schema[MissedRequest] = Schema.derived[MissedRequest]
