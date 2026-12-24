package services.chat.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class MessageBody private (private[chat] val value: String):
  require(MessageBody.canonical(value), "Invalid MessageBody")
  override def toString: String = value

object MessageBody:
  private val min = 1
  private val max = 500

  private def clean(raw: String): String =
    val points = raw.codePoints().filter { cp =>
      (cp == 10 || !Character.isISOControl(cp)) &&
      !(cp >= 0x200b && cp <= 0x200f) &&
      !(cp >= 0x2060 && cp <= 0x2064) &&
      !(cp >= 0xd800 && cp <= 0xdfff) && cp != 0xfeff
    }.toArray
    new String(points, 0, points.length).trim

  private def validLength(s: String): Boolean =
    val length = s.codePointCount(0, s.length)
    length >= min && length <= max

  private def canonical(s: String): Boolean =
    s != null && validLength(s) && s == clean(s)

  def parse(raw: String): Either[String, MessageBody] =
    val s = clean(raw)
    Either.cond(validLength(s), MessageBody(s), "Invalid body length")

  given Encoder[MessageBody] = Encoder.encodeString.contramap(_.value)
  given Decoder[MessageBody] = Decoder.decodeString.emap(parse)
  given Schema[MessageBody] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[MessageBody], "chat", "MessageBody"),
      min, max)
