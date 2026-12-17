package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Tile(x: Int, y: Int)

object Tile:
  given Encoder[Tile] = deriveEncoder[Tile]
  given Decoder[Tile] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Tile])
  given Schema[Tile] = Schema.derived[Tile]
