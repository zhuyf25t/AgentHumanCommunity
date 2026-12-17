package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum Dir8:
  case N, NE, E, SE, S, SW, W, NW, Here

object Dir8:
  def toString(value: Dir8): String = value.toString
  def fromString(raw: String): Either[String, Dir8] =
    values.find(v => toString(v) == raw).toRight("Invalid Dir8")

  given Encoder[Dir8] = Encoder.encodeString.contramap(toString)
  given Decoder[Dir8] = Decoder.decodeString.emap(fromString)
  given Schema[Dir8] =
    Schema.derivedEnumeration[Dir8].defaultStringBased
