package services.profile.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type DisplayName = String

object DisplayName:
  private val min = 1
  private val max = 16
  def parse(raw: String): Either[String, DisplayName] =
    val s = raw.trim
    val count = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) && count >= min && count <= max, s,
      "Invalid DisplayName length")

  given Encoder[DisplayName] = Encoder.encodeString.contramap(identity)
  given Decoder[DisplayName] = Decoder.decodeString.emap(parse)
  given Schema[DisplayName] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[DisplayName], "profile", "DisplayName"),
      min, max)

  private[profile] given Meta[DisplayName] =
    Meta.StringMeta.tiemap[DisplayName](parse)(identity)
