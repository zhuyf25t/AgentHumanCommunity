package services.profile.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class CardAbout private (value: String):
  require(CardAbout.canonical(value), "Invalid CardAbout")
  override def toString: String = value

object CardAbout:
  private val min = 1
  private val max = 500

  private def canonical(s: String): Boolean =
    JsonConventions.trimmedText(s, min, max)

  def parse(raw: String): Either[String, CardAbout] =
    val s = raw.trim
    Either.cond(JsonConventions.validText(raw) && canonical(s), CardAbout(s),
      "Invalid CardAbout length")

  given Encoder[CardAbout] = Encoder.encodeString.contramap(_.value)
  given Decoder[CardAbout] = Decoder.decodeString.emap(parse)
  given Schema[CardAbout] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[CardAbout], "profile", "CardAbout"),
      min, max)

  private[profile] given Meta[CardAbout] =
    Meta.StringMeta.tiemap[CardAbout](parse)(_.value)
