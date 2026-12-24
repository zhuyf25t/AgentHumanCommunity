package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class AtlasSnapshot(
  sampledAt: Timestamp, revision: AvatarRevision,
  mp: Mp, zones: List[ZoneCount]
)

object AtlasSnapshot:
  private[services] def checked(v: AtlasSnapshot): Either[String, AtlasSnapshot] =
    Either.cond(
      v.zones.distinctBy(_.zoneId).size == v.zones.size &&
      v.zones.forall(z => ZoneCount.checked(z).isRight),
      v, "Invalid atlas zones")

  given Encoder[AtlasSnapshot] =
    JsonConventions.checkedEncoder(deriveEncoder[AtlasSnapshot], checked)
  given Decoder[AtlasSnapshot] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[AtlasSnapshot]).emap(checked)
  given Schema[AtlasSnapshot] = Schema.derived[AtlasSnapshot]
