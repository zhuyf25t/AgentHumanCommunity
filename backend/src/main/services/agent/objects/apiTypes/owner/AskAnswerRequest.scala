package services.agent.objects

import io.circe.derivation.ConfiguredDecoder
import io.circe.generic.semiauto.deriveEncoder
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class AskAnswerRequest(ask: AskId, choice: ChoiceIndex)

object AskAnswerRequest:
  given Encoder[AskAnswerRequest] = deriveEncoder[AskAnswerRequest]
  given Decoder[AskAnswerRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[AskAnswerRequest])
  given Schema[AskAnswerRequest] = Schema.derived[AskAnswerRequest]
