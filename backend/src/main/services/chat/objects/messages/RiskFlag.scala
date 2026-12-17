package services.chat.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum RiskFlag:
  case InstructionLike, ContainsUrl, CredentialLike, CodeLike

object RiskFlag:
  def toString(value: RiskFlag): String = value.toString
  def fromString(raw: String): Either[String, RiskFlag] =
    values.find(v => toString(v) == raw).toRight("Invalid RiskFlag")

  given Encoder[RiskFlag] = Encoder.encodeString.contramap(toString)
  given Decoder[RiskFlag] = Decoder.decodeString.emap(fromString)
  given Schema[RiskFlag] =
    Schema.derivedEnumeration[RiskFlag].defaultStringBased
