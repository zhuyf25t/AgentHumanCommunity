package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class PromoteProgress(mine: Int, theirs: Int, needed: Int)

object PromoteProgress:
  private[services] def checked(v: PromoteProgress): Either[String, PromoteProgress] =
    Either.cond(
      v.mine >= 0 &&
      v.theirs >= 0 &&
      v.needed >= 1,
      v, "Invalid PromoteProgress")

  given Encoder[PromoteProgress] =
    JsonConventions.checkedEncoder(deriveEncoder[PromoteProgress], checked)
  given Decoder[PromoteProgress] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[PromoteProgress]).emap(checked)
  given Schema[PromoteProgress] =
    Schema.derived[PromoteProgress]
      .modify(_.mine)(_.validate(Validator.min(0)))
      .modify(_.theirs)(_.validate(Validator.min(0)))
      .modify(_.needed)(_.validate(Validator.min(1)))
