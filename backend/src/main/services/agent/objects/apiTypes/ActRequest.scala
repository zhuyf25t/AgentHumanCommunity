package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class ActRequest(action: AgentAction)

object ActRequest:
  given Encoder[ActRequest] = deriveEncoder[ActRequest]
  given Decoder[ActRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[ActRequest])
  given Schema[ActRequest] = Schema.derived[ActRequest]
