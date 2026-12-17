package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum ChatEvent:
  case Posted(message: Message)

object ChatEvent:
  given Encoder[ChatEvent] = ConfiguredEncoder.derived[ChatEvent]
  given Decoder[ChatEvent] = ConfiguredDecoder.derived[ChatEvent]
  given Schema[ChatEvent] = Schema.derived[ChatEvent]
