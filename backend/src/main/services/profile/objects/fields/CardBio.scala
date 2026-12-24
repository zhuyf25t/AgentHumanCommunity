package services.profile.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class CardBio private (value: String):
  require(CardBio.canonical(value), "Invalid CardBio")
  override def toString: String = value

object CardBio:
  private val min = 0
  private val max = 140

  private def canonical(s: String): Boolean =
    JsonConventions.trimmedText(s, min, max)

  def parse(raw: String): Either[String, CardBio] =
    val s = raw.trim
    Either.cond(JsonConventions.validText(raw) && canonical(s), CardBio(s),
      "Invalid CardBio length")

  given Encoder[CardBio] = Encoder.encodeString.contramap(_.value)
  given Decoder[CardBio] = Decoder.decodeString.emap(parse)
  given Schema[CardBio] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[CardBio], "profile", "CardBio"),
      min, max)

  private[profile] given Meta[CardBio] =
    Meta.StringMeta.tiemap[CardBio](parse)(_.value)
