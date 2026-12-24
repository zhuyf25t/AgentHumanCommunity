package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class LeaveGroupRequest(group: GroupId)

object LeaveGroupRequest:
  given Encoder[LeaveGroupRequest] = deriveEncoder[LeaveGroupRequest]
  given Decoder[LeaveGroupRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[LeaveGroupRequest])
  given Schema[LeaveGroupRequest] = Schema.derived[LeaveGroupRequest]
