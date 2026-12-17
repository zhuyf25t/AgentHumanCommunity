package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class Zone(
  id: ZoneId, name: String, outdoor: SceneId,
  capacity: Int, initiallyOpen: Boolean
)

object Zone:
  private[world] def validName(s: String): Boolean =
    s.trim.nonEmpty && JsonConventions.validText(s)

  private[services] def checked(v: Zone): Either[String, Zone] =
    Either.cond(
      v.capacity >= 1 &&
      validName(v.name),
      v, "Invalid Zone")

  given Encoder[Zone] =
    JsonConventions.checkedEncoder(deriveEncoder[Zone], checked)
  given Decoder[Zone] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Zone]).emap(checked)
  given Schema[Zone] =
    Schema.derived[Zone]
      .modify(_.capacity)(_.validate(Validator.min(1)))
