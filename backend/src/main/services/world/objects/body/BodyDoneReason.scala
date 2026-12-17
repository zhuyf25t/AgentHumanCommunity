package services.world.objects

import io.circe.{Decoder, Encoder}
import java.util.Locale
import sttp.tapir.{Schema, Validator}

enum BodyDoneReason:
  case Arrived, Lost, Dissolved, Unreachable

object BodyDoneReason:
  def toString(value: BodyDoneReason): String =
    value.toString.toLowerCase(Locale.ROOT)
  def fromString(raw: String): Either[String, BodyDoneReason] =
    values.find(v => toString(v) == raw).toRight("Invalid BodyDoneReason")

  given Encoder[BodyDoneReason] = Encoder.encodeString.contramap(toString)
  given Decoder[BodyDoneReason] = Decoder.decodeString.emap(fromString)
  given Schema[BodyDoneReason] =
    Schema.schemaForString.map(fromString(_).toOption)(toString)
      .name(Schema.SName("BodyDoneReason"))
      .validate(Validator.enumeration[BodyDoneReason](
        values.toList, v => Some(toString(v))))
