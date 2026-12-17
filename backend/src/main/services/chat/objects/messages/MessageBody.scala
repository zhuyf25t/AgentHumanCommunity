package services.chat.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type MessageBody = String

object MessageBody:
  private val min = 1
  private val max = 500
  def parse(raw: String): Either[String, MessageBody] =
    val points = raw.codePoints().filter { cp =>
      (cp == 10 || !Character.isISOControl(cp)) &&
      !(cp >= 0x200b && cp <= 0x200f) &&
      !(cp >= 0x2060 && cp <= 0x2064) &&
      !(cp >= 0xd800 && cp <= 0xdfff) && cp != 0xfeff
    }.toArray
    val s = new String(points, 0, points.length).trim
    val length = s.codePointCount(0, s.length)
    Either.cond(length >= min && length <= max, s, "Invalid body length")
  extension (body: MessageBody) private[chat] def value: String = body

  given Encoder[MessageBody] = Encoder.encodeString.contramap(identity)
  given Decoder[MessageBody] = Decoder.decodeString.emap(parse)
  given Schema[MessageBody] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[MessageBody], "chat", "MessageBody"),
      min, max)
