package services.social.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type ChannelName = String

object ChannelName:
  private val min = 1
  private val max = 24
  def parse(raw: String): Either[String, ChannelName] =
    val s = raw.trim
    val count = s.codePointCount(0, s.length)
    Either.cond(JsonConventions.validText(raw) && count >= min && count <= max, s,
      "Invalid ChannelName length")
  extension (v: ChannelName) private[social] def text: String = v

  given Encoder[ChannelName] = Encoder.encodeString.contramap(identity)
  given Decoder[ChannelName] = Decoder.decodeString.emap(parse)
  given Schema[ChannelName] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[ChannelName], "social", "ChannelName"),
      min, max)
