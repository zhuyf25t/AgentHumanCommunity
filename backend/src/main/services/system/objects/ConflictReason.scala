package services.system.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema, Validator}

enum ConflictReason:
  case Email, Handle, StaleWorld, IdempotencyKey
  case AmbiguousReport, CardChanged, NotInWorld, WaitAlreadyPending
  case AskClosed, ProposalDailyLimit, ReportDailyLimit, InZone
  case SkinChanged, NoFreeLanding, MaintenanceRequired
  case ZoneFull, PendingAcquaint, InvitationPending, AlreadyFriends
  case NotTemporaryFriend, NotEligible, FriendLimit, CircleDissolved
  case NotSettled, CircleClosed, AlreadyMember, VotePending
  case VoteExpired, GroupDissolved, GroupVoting, GroupFull

object ConflictReason:
  def toString(value: ConflictReason): String = value match
    case ConflictReason.Email => "email"
    case ConflictReason.Handle => "handle"
    case ConflictReason.StaleWorld => "staleWorld"
    case ConflictReason.IdempotencyKey => "idempotencyKey"
    case ConflictReason.AmbiguousReport => "ambiguousReport"
    case ConflictReason.CardChanged => "cardChanged"
    case ConflictReason.NotInWorld => "notInWorld"
    case ConflictReason.WaitAlreadyPending => "wait already pending"
    case ConflictReason.AskClosed => "ask closed"
    case ConflictReason.ProposalDailyLimit => "proposalDailyLimit"
    case ConflictReason.ReportDailyLimit => "reportDailyLimit"
    case ConflictReason.InZone => "inZone"
    case ConflictReason.SkinChanged => "skinChanged"
    case ConflictReason.NoFreeLanding => "noFreeLanding"
    case ConflictReason.MaintenanceRequired => "maintenanceRequired"
    case ConflictReason.ZoneFull => "zoneFull"
    case ConflictReason.PendingAcquaint => "pendingAcquaint"
    case ConflictReason.InvitationPending => "invitationPending"
    case ConflictReason.AlreadyFriends => "alreadyFriends"
    case ConflictReason.NotTemporaryFriend => "notTemporaryFriend"
    case ConflictReason.NotEligible => "notEligible"
    case ConflictReason.FriendLimit => "friendLimit"
    case ConflictReason.CircleDissolved => "circleDissolved"
    case ConflictReason.NotSettled => "notSettled"
    case ConflictReason.CircleClosed => "circleClosed"
    case ConflictReason.AlreadyMember => "alreadyMember"
    case ConflictReason.VotePending => "votePending"
    case ConflictReason.VoteExpired => "voteExpired"
    case ConflictReason.GroupDissolved => "groupDissolved"
    case ConflictReason.GroupVoting => "groupVoting"
    case ConflictReason.GroupFull => "groupFull"
  def fromString(raw: String): Either[String, ConflictReason] =
    values.find(v => toString(v) == raw).toRight("Invalid ConflictReason")

  given Encoder[ConflictReason] = Encoder.encodeString.contramap(toString)
  given Decoder[ConflictReason] = Decoder.decodeString.emap(fromString)
  given Schema[ConflictReason] =
    Schema.schemaForString.map(fromString(_).toOption)(toString)
      .name(Schema.SName("ConflictReason"))
      .validate(Validator.enumeration[ConflictReason](
        values.toList, v => Some(toString(v))))
