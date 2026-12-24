package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class DelegationRequest(choice: ControlChoice, expected: AvatarRevision)

object DelegationRequest:
  given Encoder[DelegationRequest] = deriveEncoder[DelegationRequest]
  given Decoder[DelegationRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[DelegationRequest])
  given Schema[DelegationRequest] = Schema.derived[DelegationRequest]
