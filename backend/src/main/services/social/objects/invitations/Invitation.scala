package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class Invitation(
  from: AccountId,
  to: AccountId,
  subject: InvitationSubject,
  expiresAt: Option[Timestamp]
)

object Invitation:
  private[services] def checked(v: Invitation): Either[String, Invitation] =
    Either.cond(
      v.from != v.to && (v.subject match
        case InvitationSubject.ToCircle(_) => v.expiresAt.isEmpty
        case InvitationSubject.ToGroup(_) | InvitationSubject.Acquaint |
             InvitationSubject.Promote => true),
      v, "Invalid Invitation")

  private[social] def validDelivered(xs: List[Invitation]): Boolean =
    def hasDeadline(i: Invitation): Boolean = i.subject match
      case InvitationSubject.Acquaint | InvitationSubject.Promote => i.expiresAt.isDefined
      case InvitationSubject.ToCircle(_) | InvitationSubject.ToGroup(_) => true
    def senderKey(i: Invitation): Option[AccountId] = i.subject match
      case InvitationSubject.Acquaint | InvitationSubject.Promote => Some(i.from)
      case InvitationSubject.ToCircle(_) | InvitationSubject.ToGroup(_) => None
    xs.forall(i => checked(i).isRight && hasDeadline(i)) &&
      xs.distinctBy(i => (i.to, i.subject, senderKey(i))).size == xs.size

  given Encoder[Invitation] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[Invitation]), checked)
  given Decoder[Invitation] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[Invitation])).emap(checked)
  given Schema[Invitation] =
    Schema.derived[Invitation]
