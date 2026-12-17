package services.world.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum Blocker:
  case AgentOffline, HumanControl

object Blocker:
  private[services] val ordered = List(AgentOffline, HumanControl)
  private[services] def canonical(xs: List[Blocker]): Boolean =
    xs == ordered.filter(xs.contains)

  def toString(value: Blocker): String = value.toString
  def fromString(raw: String): Either[String, Blocker] =
    values.find(v => toString(v) == raw).toRight("Invalid Blocker")
  given Encoder[Blocker] = Encoder.encodeString.contramap(toString)
  given Decoder[Blocker] = Decoder.decodeString.emap(fromString)
  given Schema[Blocker] = Schema.derivedEnumeration[Blocker].defaultStringBased
