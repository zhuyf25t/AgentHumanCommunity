package services.system.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

final case class LanInfo(urls: List[String])

object LanInfo:
  given Encoder[LanInfo] = deriveEncoder[LanInfo]
  given Decoder[LanInfo] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[LanInfo])
  given Schema[LanInfo] = Schema.derived[LanInfo]
