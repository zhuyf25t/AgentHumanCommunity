package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum ReportPolicy:
  case EachSession, NewPermanentOnly, Never

object ReportPolicy:
  def toString(value: ReportPolicy): String = value.toString
  def fromString(raw: String): Either[String, ReportPolicy] =
    values.find(v => toString(v) == raw).toRight("Invalid ReportPolicy")

  given Encoder[ReportPolicy] = Encoder.encodeString.contramap(toString)
  given Decoder[ReportPolicy] = Decoder.decodeString.emap(fromString)
  given Schema[ReportPolicy] =
    Schema.derivedEnumeration[ReportPolicy].defaultStringBased
