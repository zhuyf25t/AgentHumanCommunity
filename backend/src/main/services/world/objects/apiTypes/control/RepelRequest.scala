package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class RepelRequest(expected: AvatarRevision, target: AccountId)

object RepelRequest:
  given Encoder[RepelRequest] = deriveEncoder[RepelRequest]
  given Decoder[RepelRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[RepelRequest])
  given Schema[RepelRequest] = Schema.derived[RepelRequest]
