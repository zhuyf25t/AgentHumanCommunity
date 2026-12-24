package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class TeleportRequest(expected: AvatarRevision, target: Tile)

object TeleportRequest:
  given Encoder[TeleportRequest] = deriveEncoder[TeleportRequest]
  given Decoder[TeleportRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[TeleportRequest])
  given Schema[TeleportRequest] = Schema.derived[TeleportRequest]
