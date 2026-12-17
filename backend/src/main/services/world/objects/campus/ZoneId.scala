package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type ZoneId = String

object ZoneId:
  private val pattern = "^[a-z0-9]+(-[a-z0-9]+)*$"
  def parse(raw: String): Either[String, ZoneId] =
    Either.cond(raw.matches(pattern), raw, "Invalid ZoneId")

  given Encoder[ZoneId] = Encoder.encodeString.contramap(identity)
  given Decoder[ZoneId] = Decoder.decodeString.emap(parse)
  given Schema[ZoneId] = JsonConventions.named(
    Schema.schemaForString.as[ZoneId].validate(Validator.pattern(pattern)),
    "world", "ZoneId")
