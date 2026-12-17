package services.system.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema, Validator}

opaque type ReleaseId = String

object ReleaseId:
  private val pattern = "^rel-[0-9a-f]{64}$"
  def parse(raw: String): Either[String, ReleaseId] =
    Either.cond(raw.matches(pattern), raw, "Invalid ReleaseId")

  given Encoder[ReleaseId] = Encoder.encodeString.contramap(identity)
  given Decoder[ReleaseId] = Decoder.decodeString.emap(parse)
  given Schema[ReleaseId] =
    JsonConventions.named(Schema.schemaForString.as[ReleaseId].validate(
      Validator.pattern(pattern)), "system", "ReleaseId")
