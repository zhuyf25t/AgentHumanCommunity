package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class WalkInput(seq: WalkSeq, direction: Facing)

object WalkInput:
  given Encoder[WalkInput] = deriveEncoder[WalkInput]
  given Decoder[WalkInput] = JsonConventions.closedRecord(ConfiguredDecoder.derived[WalkInput])
  given Schema[WalkInput] = Schema.derived[WalkInput]
