package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Skin(id: SkinId, name: String, series: String)

object Skin:
  given Encoder[Skin] = deriveEncoder[Skin]
  given Decoder[Skin] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Skin])
  given Schema[Skin] = Schema.derived[Skin]
