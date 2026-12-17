package services.world.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum ControlChoice:
  case Human, Agent, Take20

object ControlChoice:
  def toString(value: ControlChoice): String = value.toString
  def fromString(raw: String): Either[String, ControlChoice] =
    values.find(v => toString(v) == raw).toRight("Invalid ControlChoice")
  given Encoder[ControlChoice] = Encoder.encodeString.contramap(toString)
  given Decoder[ControlChoice] = Decoder.decodeString.emap(fromString)
  given Schema[ControlChoice] = Schema.derivedEnumeration[ControlChoice].defaultStringBased
