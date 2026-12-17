package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum Tie:
  case Stranger, Pending, TempFriend, Friend, Blocked

object Tie:
  def toString(value: Tie): String = value.toString
  def fromString(raw: String): Either[String, Tie] =
    values.find(v => toString(v) == raw).toRight("Invalid Tie")

  given Encoder[Tie] = Encoder.encodeString.contramap(toString)
  given Decoder[Tie] = Decoder.decodeString.emap(fromString)
  given Schema[Tie] =
    Schema.derivedEnumeration[Tie].defaultStringBased
