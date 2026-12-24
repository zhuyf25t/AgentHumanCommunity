package services.community.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class GlobalText private (value: String):
  require(GlobalText.canonical(value), "Invalid GlobalText")
  override def toString: String = value

object GlobalText:
  private val min = 1
  private[services] val limit = 200

  private def clean(raw: String): String =
    val flat = raw.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
    val kept = flat.codePoints().filter { cp =>
      !Character.isISOControl(cp) && cp != 0x202d && cp != 0x202e
    }.toArray
    new String(kept, 0, kept.length).trim

  private def validLength(s: String): Boolean =
    val count = s.codePointCount(0, s.length)
    count >= min && count <= limit

  private def canonical(s: String): Boolean =
    s != null && JsonConventions.validText(s) && validLength(s) && s == clean(s)

  def parse(raw: String): Either[String, GlobalText] =
    if !JsonConventions.validText(raw) then Left("Invalid text")
    else
      val s = clean(raw)
      Either.cond(validLength(s), GlobalText(s), "Invalid text")

  private[community] def fromStored(raw: String): Either[String, GlobalText] =
    parse(raw).filterOrElse(_.value == raw, "Non-canonical excerpt")

  given Encoder[GlobalText] = Encoder.encodeString.contramap(_.value)
  given Decoder[GlobalText] = Decoder.decodeString.emap(parse)
  given Schema[GlobalText] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[GlobalText],
        "community", "GlobalText"), min, limit)

  private[community] given Meta[GlobalText] =
    Meta.StringMeta.tiemap[GlobalText](fromStored)(_.value)
