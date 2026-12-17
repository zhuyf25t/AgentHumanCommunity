package services.realtime.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum TabRole:
  case Pilot, Occupied, Monitor

object TabRole:
  def toString(value: TabRole): String = value.toString
  def fromString(raw: String): Either[String, TabRole] =
    values.find(v => toString(v) == raw).toRight("Invalid TabRole")

  given Encoder[TabRole] = Encoder.encodeString.contramap(toString)
  given Decoder[TabRole] = Decoder.decodeString.emap(fromString)
  given Schema[TabRole] =
    Schema.derivedEnumeration[TabRole].defaultStringBased
