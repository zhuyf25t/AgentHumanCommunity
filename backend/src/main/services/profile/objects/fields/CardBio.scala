package services.profile.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type CardBio = String

object CardBio:
  private val min = 0
  private val max = 140
  def parse(raw: String): Either[String, CardBio] =
    val s = raw.trim
    val count = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) && count >= min && count <= max, s,
      "Invalid CardBio length")

  given Encoder[CardBio] = Encoder.encodeString.contramap(identity)
  given Decoder[CardBio] = Decoder.decodeString.emap(parse)
  given Schema[CardBio] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[CardBio], "profile", "CardBio"),
      min, max)

  private[profile] given Meta[CardBio] =
    Meta.StringMeta.tiemap[CardBio](parse)(identity)
