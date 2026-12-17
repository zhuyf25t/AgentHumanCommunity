package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Visibility(invisible: Boolean)

object Visibility:
  given Encoder[Visibility] = deriveEncoder[Visibility]
  given Decoder[Visibility] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Visibility])
  given Schema[Visibility] = Schema.derived[Visibility]
