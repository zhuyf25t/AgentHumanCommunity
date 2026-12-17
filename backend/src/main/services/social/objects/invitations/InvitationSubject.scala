package services.social.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.social.objects.InvitationSubject.{Acquaint, Promote}
import sttp.tapir.{Schema, Validator}

enum InvitationSubject:
  case Acquaint
  case Promote
  case ToCircle(circle: CircleId)
  case ToGroup(group: GroupId)

object InvitationSubject:
  given Encoder[InvitationSubject] = ConfiguredEncoder.derived[InvitationSubject]
  given Decoder[InvitationSubject] = ConfiguredDecoder.derived[InvitationSubject]
  given Schema[InvitationSubject] = Schema.derived[InvitationSubject]

type FriendInvitationSubject =
  InvitationSubject.Acquaint.type | InvitationSubject.Promote.type

object FriendInvitationSubject:
  private final case class Wire(kind: String)

  private def read(w: Wire): Option[FriendInvitationSubject] =
    w.kind match
      case "Acquaint" => Some(Acquaint)
      case "Promote"  => Some(Promote)
      case _          => None

  private def write(s: FriendInvitationSubject): Wire =
    s match
      case Acquaint => Wire("Acquaint")
      case Promote  => Wire("Promote")

  given Encoder[FriendInvitationSubject] =
    deriveEncoder[Wire].contramap(write)
  given Decoder[FriendInvitationSubject] =
    services.system.objects.JsonConventions.closedRecord(ConfiguredDecoder.derived[Wire]).emap(w =>
      read(w).toRight("Invalid friend invitation subject"))
  given Schema[FriendInvitationSubject] =
    Schema.derived[Wire]
      .modify(_.kind)(_.validate(Validator.enumeration(List("Acquaint", "Promote"))))
      .map[FriendInvitationSubject](read)(write)
      .name(Schema.SName("FriendInvitationSubject"))
