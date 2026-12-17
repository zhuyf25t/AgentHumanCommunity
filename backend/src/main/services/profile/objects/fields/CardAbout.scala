package services.profile.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type CardAbout = String

object CardAbout:
  private val min = 1
  private val max = 500
  def parse(raw: String): Either[String, CardAbout] =
    val s = raw.trim
    val count = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) && count >= min && count <= max, s,
      "Invalid CardAbout length")

  given Encoder[CardAbout] = Encoder.encodeString.contramap(identity)
  given Decoder[CardAbout] = Decoder.decodeString.emap(parse)
  given Schema[CardAbout] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[CardAbout], "profile", "CardAbout"),
      min, max)

  private[profile] given Meta[CardAbout] =
    Meta.StringMeta.tiemap[CardAbout](parse)(identity)
