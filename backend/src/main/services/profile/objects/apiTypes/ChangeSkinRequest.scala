package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class ChangeSkinRequest(expected: SkinId, skinId: SkinId)

object ChangeSkinRequest:
  given Encoder[ChangeSkinRequest] = deriveEncoder[ChangeSkinRequest]
  given Decoder[ChangeSkinRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[ChangeSkinRequest])
  given Schema[ChangeSkinRequest] = Schema.derived[ChangeSkinRequest]
