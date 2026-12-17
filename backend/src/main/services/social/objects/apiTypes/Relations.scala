package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class Relations(
  friends: List[Friendship],
  circles: List[Circle],
  groups: List[Group],
  incoming: List[Invitation],
  outgoing: List[Invitation],
  blocked: List[AccountId]
)

object Relations:
  private[services] def checked(v: Relations): Either[String, Relations] =
    val friends = v.friends
    val complete = friends.forall { f =>
      f.tier match
        case FriendTier.Temporary(_) => f.progress.exists(p => PromoteProgress.checked(p).isRight)
        case FriendTier.Permanent    => f.progress.isEmpty
    }
    Either.cond(
      Invitation.validDelivered(v.incoming ++ v.outgoing) &&
      v.blocked.distinct.size == v.blocked.size &&
      complete && friends.distinctBy(_.other).size == friends.size &&
      v.groups.forall(g => Group.checked(g).isRight) &&
      v.circles.forall(c => Circle.checked(c).isRight),
      v, "Invalid relations snapshot")

  given Encoder[Relations] =
    JsonConventions.checkedEncoder(deriveEncoder[Relations], checked)
  given Decoder[Relations] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Relations]).emap(checked)
  given Schema[Relations] = Schema.derived[Relations]
