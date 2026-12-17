package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{ActorKind, Handle}
import services.profile.objects.{CampusIdentity, CardBio, College, DisplayName, InterestTag}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class NearbyBrief(
  handle: Handle,
  name: DisplayName,
  via: ActorKind,
  dist: Int,
  dir: Dir8,
  tie: Tie,
  bio: CardBio,
  tags: List[InterestTag],
  college: Option[College],
  campusIdentity: Option[CampusIdentity]
)

object NearbyBrief:
  private[services] def checked(v: NearbyBrief): Either[String, NearbyBrief] =
    Either.cond(
      v.dist >= 0 && InterestTag.validList(v.tags),
      v, "Invalid NearbyBrief")

  given Encoder[NearbyBrief] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[NearbyBrief]), checked)
  given Decoder[NearbyBrief] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[NearbyBrief])).emap(checked)
  given Schema[NearbyBrief] =
    Schema.derived[NearbyBrief]
      .modify(_.dist)(_.validate(Validator.min(0)))
      .modify(_.tags)(_ => InterestTag.listSchema)
