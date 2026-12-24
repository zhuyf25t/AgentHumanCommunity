package services.social.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class ChannelName private (value: String):
  require(ChannelName.canonical(value), "Invalid ChannelName")
  override def toString: String = value
  private[social] def text: String = value

object ChannelName:
  private val min = 1
  private val max = 24

  private def canonical(s: String): Boolean =
    JsonConventions.trimmedText(s, min, max)

  def parse(raw: String): Either[String, ChannelName] =
    val s = raw.trim
    Either.cond(JsonConventions.validText(raw) && canonical(s), ChannelName(s),
      "Invalid ChannelName length")

  given Encoder[ChannelName] = Encoder.encodeString.contramap(_.value)
  given Decoder[ChannelName] = Decoder.decodeString.emap(parse)
  given Schema[ChannelName] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[ChannelName], "social", "ChannelName"),
      min, max)
