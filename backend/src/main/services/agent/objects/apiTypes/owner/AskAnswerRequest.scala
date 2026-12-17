package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type ChoiceIndex = Int
object ChoiceIndex:
  def parse(raw: Int): Either[String, ChoiceIndex] =
    Either.cond(raw >= 0 && raw < 4, raw, "Invalid choice")
  def fits(index: ChoiceIndex, ask: OwnerAsk): Boolean = index < ask.options.size
  given Encoder[ChoiceIndex] = Encoder.encodeInt.contramap(identity)
  given Decoder[ChoiceIndex] = JsonConventions.strictInt.emap(parse)
  given Schema[ChoiceIndex] = JsonConventions.named(
    Schema.schemaForInt.as[ChoiceIndex].validate(Validator.min(0)).validate(Validator.max(3)), "agent", "ChoiceIndex")

final case class AskAnswerRequest(ask: AskId, choice: ChoiceIndex)

object AskAnswerRequest:
  given Encoder[AskAnswerRequest] = deriveEncoder[AskAnswerRequest]
  given Decoder[AskAnswerRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[AskAnswerRequest])
  given Schema[AskAnswerRequest] = Schema.derived[AskAnswerRequest]
