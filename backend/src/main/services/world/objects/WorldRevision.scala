package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type WorldRevision = String

object WorldRevision:
  private val pattern = "^[0-9a-f]{32}$"
  def parse(raw: String): Either[String, WorldRevision] =
    Either.cond(raw.matches(pattern), raw, "Invalid WorldRevision")
  given Encoder[WorldRevision] = Encoder.encodeString.contramap(identity)
  given Decoder[WorldRevision] = Decoder.decodeString.emap(parse)
  given Schema[WorldRevision] = JsonConventions.named(
    Schema.schemaForString.as[WorldRevision].validate(Validator.pattern(pattern)),
    "world", "WorldRevision")
