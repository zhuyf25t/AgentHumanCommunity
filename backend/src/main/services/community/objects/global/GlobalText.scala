package services.community.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type GlobalText = String

object GlobalText:
  private val min = 1
  private[services] val limit = 200

  def parse(raw: String): Either[String, GlobalText] =
    if !JsonConventions.validText(raw) then return Left("Invalid text")
    val flat = raw.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
    val kept = flat.codePoints().filter { cp =>
      !Character.isISOControl(cp) && cp != 0x202d && cp != 0x202e
    }.toArray
    val s = new String(kept, 0, kept.length).trim
    val count = s.codePointCount(0, s.length)
    Either.cond(count >= min && count <= limit, s, "Invalid text")

  private[community] def fromStored(raw: String): Either[String, GlobalText] =
    parse(raw).filterOrElse(_ == raw, "Non-canonical excerpt")

  given Encoder[GlobalText] = Encoder.encodeString.contramap(identity)
  given Decoder[GlobalText] = Decoder.decodeString.emap(parse)
  given Schema[GlobalText] =
    JsonConventions.textBounds(
      JsonConventions.named(Schema.schemaForString.as[GlobalText],
        "community", "GlobalText"), min, limit)

  private[community] given Meta[GlobalText] =
    Meta.StringMeta.tiemap[GlobalText](fromStored)(identity)
