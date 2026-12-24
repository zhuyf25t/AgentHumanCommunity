package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class UsePortalRequest(expected: AvatarRevision, entrance: Tile)

object UsePortalRequest:
  given Encoder[UsePortalRequest] = deriveEncoder[UsePortalRequest]
  given Decoder[UsePortalRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[UsePortalRequest])
  given Schema[UsePortalRequest] = Schema.derived[UsePortalRequest]
