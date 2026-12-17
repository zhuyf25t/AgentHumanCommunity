package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum InviteKind:
  case Acquaint, Promote, ToCircle, ToGroup

object InviteKind:
  def toString(value: InviteKind): String = value.toString
  def fromString(raw: String): Either[String, InviteKind] =
    values.find(v => toString(v) == raw).toRight("Invalid InviteKind")

  given Encoder[InviteKind] = Encoder.encodeString.contramap(toString)
  given Decoder[InviteKind] = Decoder.decodeString.emap(fromString)
  given Schema[InviteKind] =
    Schema.derivedEnumeration[InviteKind].defaultStringBased
