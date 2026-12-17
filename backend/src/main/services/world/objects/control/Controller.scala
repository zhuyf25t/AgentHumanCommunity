package services.world.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum Controller:
  case Human
  case Agent(hp: Hp)

object Controller:
  given Encoder[Controller] = ConfiguredEncoder.derived[Controller]
  given Decoder[Controller] = ConfiguredDecoder.derived[Controller]
  given Schema[Controller] = Schema.derived[Controller]
