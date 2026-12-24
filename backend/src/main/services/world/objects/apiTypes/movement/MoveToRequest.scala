package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class MoveToRequest(expected: AvatarRevision, target: Tile)

object MoveToRequest:
  given Encoder[MoveToRequest] = deriveEncoder[MoveToRequest]
  given Decoder[MoveToRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[MoveToRequest])
  given Schema[MoveToRequest] = Schema.derived[MoveToRequest]
