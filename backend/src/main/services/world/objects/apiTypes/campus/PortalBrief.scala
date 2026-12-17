package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class PortalBrief(entrance: Tile, destination: SceneId)

object PortalBrief:
  given Encoder[PortalBrief] = deriveEncoder[PortalBrief]
  given Decoder[PortalBrief] = JsonConventions.closedRecord(ConfiguredDecoder.derived[PortalBrief])
  given Schema[PortalBrief] = Schema.derived[PortalBrief]
