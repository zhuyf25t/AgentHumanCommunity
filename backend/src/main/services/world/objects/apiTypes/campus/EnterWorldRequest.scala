package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class EnterWorldRequest(zoneId: ZoneId, expected: AvatarRevision)

object EnterWorldRequest:
  given Encoder[EnterWorldRequest] = deriveEncoder[EnterWorldRequest]
  given Decoder[EnterWorldRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[EnterWorldRequest])
  given Schema[EnterWorldRequest] = Schema.derived[EnterWorldRequest]
