package services.profile.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, DecodingFailure, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CardPatch(
  displayName: Option[FieldChange[DisplayName]],
  bio: Option[FieldChange[CardBio]],
  tags: Option[FieldChange[List[InterestTag]]],
  about: Option[FieldChange[Option[CardAbout]]]
)

object CardPatch:
  private val encode = deriveEncoder[CardPatch]
  given Encoder[CardPatch] = JsonConventions.checkedEncoder[CardPatch](
    Encoder.instance(patch => encode(patch).deepDropNullValues),
    patch => Either.cond(valid(patch), patch, "Invalid card patch"))

  private[profile] def valid(p: CardPatch): Boolean =
    def changed[A](field: Option[FieldChange[A]]): Boolean =
      field.forall(x => x.before != x.after)
    (p.displayName.isDefined || p.bio.isDefined ||
     p.tags.isDefined || p.about.isDefined) &&
      changed(p.displayName) && changed(p.bio) &&
      changed(p.tags) && changed(p.about) &&
      p.tags.forall(x => InterestTag.validList(x.before) && InterestTag.validList(x.after))
  private val strict = JsonConventions.closedRecord(ConfiguredDecoder.derived[CardPatch])
  given Decoder[CardPatch] = Decoder.instance { cursor =>
    val hasNull = cursor.value.asObject.exists(_.values.exists { edit =>
      edit.isNull || edit.asObject.exists(_.values.exists(_.isNull))
    })
    if hasNull then Left(DecodingFailure("Omit empty fields", cursor.history))
    else strict(cursor).flatMap { p =>
      Either.cond(valid(p), p, DecodingFailure("Invalid card patch", cursor.history))
    }
  }
  given Schema[CardPatch] =
    given Schema[List[InterestTag]] = InterestTag.listSchema
    Schema.derived[CardPatch]
