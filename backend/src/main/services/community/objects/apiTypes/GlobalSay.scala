package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class GlobalSay(text: GlobalText)

object GlobalSay:
  given Encoder[GlobalSay] = deriveEncoder[GlobalSay]
  given Decoder[GlobalSay] = JsonConventions.closedRecord(ConfiguredDecoder.derived[GlobalSay])
  given Schema[GlobalSay] = Schema.derived[GlobalSay]
