package services.social.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.{Timestamp}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum CirclePhase:
  case Proposed(expiresAt: Timestamp)
  case Forming(deadline: Timestamp)
  case Settled(openness: Openness)
  case Dissolved

object CirclePhase:
  given Encoder[CirclePhase] = ConfiguredEncoder.derived[CirclePhase]
  given Decoder[CirclePhase] = ConfiguredDecoder.derived[CirclePhase]
  given Schema[CirclePhase] = Schema.derived[CirclePhase]
