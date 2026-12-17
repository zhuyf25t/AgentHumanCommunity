package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum AutoAccept:
  case Never, FriendsOnly, Everyone

object AutoAccept:
  def toString(value: AutoAccept): String = value.toString
  def fromString(raw: String): Either[String, AutoAccept] =
    values.find(v => toString(v) == raw).toRight("Invalid AutoAccept")

  given Encoder[AutoAccept] = Encoder.encodeString.contramap(toString)
  given Decoder[AutoAccept] = Decoder.decodeString.emap(fromString)
  given Schema[AutoAccept] =
    Schema.derivedEnumeration[AutoAccept].defaultStringBased
