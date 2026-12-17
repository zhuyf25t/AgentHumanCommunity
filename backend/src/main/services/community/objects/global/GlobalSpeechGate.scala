package services.community.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

enum GlobalSpeechGate:
  case Allowed
  case NewAccount(canSpeakAt: Timestamp)
  case Muted(canSpeakAt: Timestamp)

object GlobalSpeechGate:
  given Encoder[GlobalSpeechGate] = ConfiguredEncoder.derived[GlobalSpeechGate]
  given Decoder[GlobalSpeechGate] = ConfiguredDecoder.derived[GlobalSpeechGate]
  given Schema[GlobalSpeechGate] = Schema.derived[GlobalSpeechGate]
