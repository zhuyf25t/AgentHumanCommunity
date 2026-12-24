package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class CircleMembershipRequest(circle: CircleId)

object CircleMembershipRequest:
  given Encoder[CircleMembershipRequest] = deriveEncoder[CircleMembershipRequest]
  given Decoder[CircleMembershipRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleMembershipRequest])
  given Schema[CircleMembershipRequest] = Schema.derived[CircleMembershipRequest]
