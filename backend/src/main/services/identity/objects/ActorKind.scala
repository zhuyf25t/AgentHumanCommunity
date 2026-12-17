package services.identity.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum ActorKind:
  case Human, Agent

object ActorKind:
  def toString(value: ActorKind): String = value.toString
  def fromString(raw: String): Either[String, ActorKind] =
    values.find(v => toString(v) == raw).toRight("Invalid ActorKind")

  given Encoder[ActorKind] = Encoder.encodeString.contramap(toString)
  given Decoder[ActorKind] = Decoder.decodeString.emap(fromString)
  given Schema[ActorKind] =
    Schema.derivedEnumeration[ActorKind].defaultStringBased
