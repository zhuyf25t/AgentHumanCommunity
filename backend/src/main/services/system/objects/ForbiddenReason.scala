package services.system.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema, Validator}

enum ForbiddenReason:
  case HumanOnly, AgentOnly, Invite, Banned
  case Origin, Csrf, Pilot, Conversation
  case HumanTarget, GreetDisabled, CircleDisabled, Muted
  case NewAccount
  case Blocked, NotFriends, NotCreator, NotMember
  case GroupOwnerRequired, PermanentFriendRequired, DelegatedToAgent

object ForbiddenReason:
  def toString(value: ForbiddenReason): String = value match
    case ForbiddenReason.HumanOnly => "humanOnly"
    case ForbiddenReason.AgentOnly => "agentOnly"
    case ForbiddenReason.Invite => "invite"
    case ForbiddenReason.Banned => "banned"
    case ForbiddenReason.Origin => "origin"
    case ForbiddenReason.Csrf => "csrf"
    case ForbiddenReason.Pilot => "pilot"
    case ForbiddenReason.Conversation => "conversation"
    case ForbiddenReason.HumanTarget => "humanTarget"
    case ForbiddenReason.GreetDisabled => "greetDisabled"
    case ForbiddenReason.CircleDisabled => "circleDisabled"
    case ForbiddenReason.Muted => "muted"
    case ForbiddenReason.NewAccount => "newAccount"
    case ForbiddenReason.Blocked => "blocked"
    case ForbiddenReason.NotFriends => "notFriends"
    case ForbiddenReason.NotCreator => "notCreator"
    case ForbiddenReason.NotMember => "notMember"
    case ForbiddenReason.GroupOwnerRequired => "groupOwner"
    case ForbiddenReason.PermanentFriendRequired => "permanentFriend"
    case ForbiddenReason.DelegatedToAgent => "delegatedToAgent"
  def fromString(raw: String): Either[String, ForbiddenReason] =
    values.find(v => toString(v) == raw).toRight("Invalid ForbiddenReason")

  given Encoder[ForbiddenReason] = Encoder.encodeString.contramap(toString)
  given Decoder[ForbiddenReason] = Decoder.decodeString.emap(fromString)
  given Schema[ForbiddenReason] =
    Schema.schemaForString.map(fromString(_).toOption)(toString)
      .name(Schema.SName("ForbiddenReason"))
      .validate(Validator.enumeration[ForbiddenReason](
        values.toList, v => Some(toString(v))))
