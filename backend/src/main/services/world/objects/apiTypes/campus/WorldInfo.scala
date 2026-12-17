package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, ReleaseId}
import sttp.tapir.{Schema}

final case class WorldInfo(release: ReleaseId, maps: List[MapMeta], rules: GameRules)

object WorldInfo:
  private[services] def checked(v: WorldInfo): Either[String, WorldInfo] =
    Either.cond(
      v.maps.distinctBy(_.scene).size == v.maps.size &&
      v.maps.forall(m => MapMeta.checked(m).isRight) &&
      GameRules.checked(v.rules).isRight,
      v, "Invalid world snapshot")

  given Encoder[WorldInfo] =
    JsonConventions.checkedEncoder(deriveEncoder[WorldInfo], checked)
  given Decoder[WorldInfo] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[WorldInfo]).emap(checked)
  given Schema[WorldInfo] = Schema.derived[WorldInfo]
