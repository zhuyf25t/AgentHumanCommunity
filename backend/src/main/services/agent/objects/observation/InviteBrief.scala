package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{Handle}
import services.social.objects.{CircleId, GroupId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

enum InviteBrief:
  case Acquaint(from: Handle, expiresInSec: Int)
  case Promote(from: Handle, expiresInSec: Int)
  case ToCircle(from: Handle, circle: CircleId)
  case ToGroup(from: Handle, group: GroupId, expiresInSec: Option[Int])

  def kind: InviteKind = this match
    case Acquaint(_, _)  => InviteKind.Acquaint
    case Promote(_, _)   => InviteKind.Promote
    case ToCircle(_, _) => InviteKind.ToCircle
    case ToGroup(_, _, _) => InviteKind.ToGroup

object InviteBrief:
  private[services] def checked(v: InviteBrief): Either[String, InviteBrief] =
    val valid = v match
      case Acquaint(_, t) => t > 0
      case Promote(_, t)  => t > 0
      case ToCircle(_, _) => true
      case ToGroup(_, _, t)  => t.forall(_ > 0)
    Either.cond(valid, v, "Invalid invitation expiry")

  given Encoder[InviteBrief] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(ConfiguredEncoder.derived[InviteBrief]), checked)
  given Decoder[InviteBrief] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      ConfiguredDecoder.derived[InviteBrief]).emap(checked)
  given Schema[InviteBrief] =
    given Schema[Int] = Schema.schemaForInt.validate(Validator.min(1))
    Schema.derived[InviteBrief]
