package services.agent.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema}

enum ReplyScope:
  case PermanentFriends, FriendsAndCircles, Everyone

object ReplyScope:
  def toString(value: ReplyScope): String = value.toString
  def fromString(raw: String): Either[String, ReplyScope] =
    values.find(v => toString(v) == raw).toRight("Invalid ReplyScope")

  given Encoder[ReplyScope] = Encoder.encodeString.contramap(toString)
  given Decoder[ReplyScope] = Decoder.decodeString.emap(fromString)
  given Schema[ReplyScope] =
    Schema.derivedEnumeration[ReplyScope].defaultStringBased
