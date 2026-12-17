package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class ZoneCount(
  zoneId: ZoneId, name: String,
  online: Int, capacity: Int, isOpen: Boolean
)

object ZoneCount:
  private[services] def checked(v: ZoneCount): Either[String, ZoneCount] =
    Either.cond(
      Zone.validName(v.name) && v.online >= 0 &&
      v.capacity >= 1 &&
      v.online <= v.capacity,
      v, "Invalid ZoneCount")

  given Encoder[ZoneCount] =
    JsonConventions.checkedEncoder(deriveEncoder[ZoneCount], checked)
  given Decoder[ZoneCount] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[ZoneCount]).emap(checked)
  given Schema[ZoneCount] =
    Schema.derived[ZoneCount]
      .modify(_.online)(_.validate(Validator.min(0)))
      .modify(_.capacity)(_.validate(Validator.min(1)))
