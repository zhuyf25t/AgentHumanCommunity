package services.social.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum Openness:
  case Open, Closed

object Openness:
  def toString(value: Openness): String = value.toString
  def fromString(raw: String): Either[String, Openness] =
    values.find(v => toString(v) == raw).toRight("Invalid Openness")

  given Encoder[Openness] = Encoder.encodeString.contramap(toString)
  given Decoder[Openness] = Decoder.decodeString.emap(fromString)
  given Schema[Openness] =
    Schema.derivedEnumeration[Openness].defaultStringBased
