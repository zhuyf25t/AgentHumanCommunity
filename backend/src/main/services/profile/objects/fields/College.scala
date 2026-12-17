package services.profile.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type College = String

object College:
  private val min = 1
  private val max = 20
  def parse(raw: String): Either[String, College] =
    val s = raw.trim
    val count = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) && count >= min && count <= max, s,
      "Invalid College length")

  given Encoder[College] = Encoder.encodeString.contramap(identity)
  given Decoder[College] = Decoder.decodeString.emap(parse)
  given Schema[College] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[College],
        "profile", "College"), min, max)

  private[profile] given Meta[College] =
    Meta.StringMeta.tiemap[College](parse)(identity)
