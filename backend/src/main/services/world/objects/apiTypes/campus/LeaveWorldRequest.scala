package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class LeaveWorldRequest(expected: AvatarRevision)

object LeaveWorldRequest:
  given Encoder[LeaveWorldRequest] = deriveEncoder[LeaveWorldRequest]
  given Decoder[LeaveWorldRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[LeaveWorldRequest])
  given Schema[LeaveWorldRequest] = Schema.derived[LeaveWorldRequest]
