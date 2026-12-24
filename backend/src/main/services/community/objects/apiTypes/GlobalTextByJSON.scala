package services.community.objects

import io.circe.derivation.ConfiguredDecoder
import io.circe.generic.semiauto.deriveEncoder
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class GlobalTextByJSON(text: GlobalText)

object GlobalTextByJSON:
  given Encoder[GlobalTextByJSON] = deriveEncoder[GlobalTextByJSON]
  given Decoder[GlobalTextByJSON] = JsonConventions.closedRecord(ConfiguredDecoder.derived[GlobalTextByJSON])
  given Schema[GlobalTextByJSON] = Schema.derived[GlobalTextByJSON]
