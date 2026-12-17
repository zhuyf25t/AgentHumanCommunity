package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CardFace(
  displayName: DisplayName,
  skinId: SkinId,
  bio: CardBio,
  tags: List[InterestTag],
  college: Option[College] = None,
  campusIdentity: Option[CampusIdentity] = None,
  about: Option[CardAbout] = None
)

object CardFace:
  private def checked(face: CardFace): Either[String, CardFace] =
    Either.cond(InterestTag.validList(face.tags), face, "Invalid tags")

  given Encoder[CardFace] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[CardFace]), checked)
  given Decoder[CardFace] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[CardFace])).emap(checked)
  given Schema[CardFace] =
    Schema.derived[CardFace].modify(_.tags)(_ => InterestTag.listSchema)
