package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{SceneId}
import sttp.tapir.{Schema, Validator}

final case class CrowdMap(
  scene: SceneId,
  crowds: List[Crowd],
  invisible: Boolean
)

object CrowdMap:
  private[community] val limit = 50

  private[services] def checked(v: CrowdMap): Either[String, CrowdMap] =
    Either.cond(v.crowds.sizeIs <= limit, v, "Too many crowds")

  given Encoder[CrowdMap] =
    JsonConventions.checkedEncoder(deriveEncoder[CrowdMap], checked)
  given Decoder[CrowdMap] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[CrowdMap]).emap(checked)
  given Schema[CrowdMap] =
    Schema.derived[CrowdMap]
      .modify(_.crowds)(_.validate(Validator.maxSize(limit)))
