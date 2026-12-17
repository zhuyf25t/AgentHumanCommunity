package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class MapMeta(
  scene: SceneId,
  zoneId: ZoneId,
  width: Int,
  height: Int,
  tileSizePx: Int,
  attribution: String
)

object MapMeta:
  private[services] def checked(v: MapMeta): Either[String, MapMeta] =
    Either.cond(
      v.width >= 1 &&
      v.height >= 1 &&
      v.tileSizePx >= 1,
      v, "Invalid MapMeta")

  given Encoder[MapMeta] =
    JsonConventions.checkedEncoder(deriveEncoder[MapMeta], checked)
  given Decoder[MapMeta] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[MapMeta]).emap(checked)
  given Schema[MapMeta] =
    Schema.derived[MapMeta]
      .modify(_.width)(_.validate(Validator.min(1)))
      .modify(_.height)(_.validate(Validator.min(1)))
      .modify(_.tileSizePx)(_.validate(Validator.min(1)))
