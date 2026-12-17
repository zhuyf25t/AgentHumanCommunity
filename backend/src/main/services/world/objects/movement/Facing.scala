package services.world.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum Facing:
  case N, E, S, W

object Facing:
  def toString(value: Facing): String = value.toString
  def fromString(raw: String): Either[String, Facing] =
    values.find(v => toString(v) == raw).toRight("Invalid Facing")

  given Encoder[Facing] = Encoder.encodeString.contramap(toString)
  given Decoder[Facing] = Decoder.decodeString.emap(fromString)
  given Schema[Facing] =
    Schema.derivedEnumeration[Facing].defaultStringBased
