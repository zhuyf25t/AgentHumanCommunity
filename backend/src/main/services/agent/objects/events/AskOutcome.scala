package services.agent.objects

import services.system.objects.JsonConventions.given
import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum AskOutcome:
  case Selected(index: ChoiceIndex)
  case Expired

object AskOutcome:
  given Encoder[AskOutcome] = ConfiguredEncoder.derived[AskOutcome]
  given Decoder[AskOutcome] = ConfiguredDecoder.derived[AskOutcome]
  given Schema[AskOutcome] = Schema.derived[AskOutcome]
