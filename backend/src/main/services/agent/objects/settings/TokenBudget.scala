package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum TokenBudget:
  case Lean, Standard, Generous

object TokenBudget:
  def toString(value: TokenBudget): String = value.toString
  def fromString(raw: String): Either[String, TokenBudget] =
    values.find(v => toString(v) == raw).toRight("Invalid TokenBudget")

  given Encoder[TokenBudget] = Encoder.encodeString.contramap(toString)
  given Decoder[TokenBudget] = Decoder.decodeString.emap(fromString)
  given Schema[TokenBudget] =
    Schema.derivedEnumeration[TokenBudget].defaultStringBased
