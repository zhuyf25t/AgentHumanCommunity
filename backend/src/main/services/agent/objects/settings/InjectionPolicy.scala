package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum InjectionPolicy:
  case PauseAndAsk, IgnoreAndLog, BlockSender

object InjectionPolicy:
  def toString(value: InjectionPolicy): String = value.toString
  def fromString(raw: String): Either[String, InjectionPolicy] =
    values.find(v => toString(v) == raw).toRight("Invalid InjectionPolicy")

  given Encoder[InjectionPolicy] = Encoder.encodeString.contramap(toString)
  given Decoder[InjectionPolicy] = Decoder.decodeString.emap(fromString)
  given Schema[InjectionPolicy] =
    Schema.derivedEnumeration[InjectionPolicy].defaultStringBased
