package services.profile.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class DisplayName private (value: String):
  require(DisplayName.canonical(value), "Invalid DisplayName")
  override def toString: String = value

object DisplayName:
  private val min = 1
  private val max = 16

  private def canonical(s: String): Boolean =
    JsonConventions.trimmedText(s, min, max)

  def parse(raw: String): Either[String, DisplayName] =
    val s = raw.trim
    Either.cond(JsonConventions.validText(raw) && canonical(s), DisplayName(s),
      "Invalid DisplayName length")

  given Encoder[DisplayName] = Encoder.encodeString.contramap(_.value)
  given Decoder[DisplayName] = Decoder.decodeString.emap(parse)
  given Schema[DisplayName] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[DisplayName], "profile", "DisplayName"),
      min, max)

  private[profile] given Meta[DisplayName] =
    Meta.StringMeta.tiemap[DisplayName](parse)(_.value)
