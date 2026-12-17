package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum CircleStage:
  case Proposed, Forming, Open, Closed

object CircleStage:
  def toString(value: CircleStage): String = value.toString
  def fromString(raw: String): Either[String, CircleStage] =
    values.find(v => toString(v) == raw).toRight("Invalid CircleStage")

  given Encoder[CircleStage] = Encoder.encodeString.contramap(toString)
  given Decoder[CircleStage] = Decoder.decodeString.emap(fromString)
  given Schema[CircleStage] =
    Schema.derivedEnumeration[CircleStage].defaultStringBased
