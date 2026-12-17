package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema, Validator}

final case class EventEnvelope(
  seq: Long,
  at: Timestamp,
  event: AgentEvent
)

object EventEnvelope:
  private[agent] def checked(v: EventEnvelope): Either[String, EventEnvelope] =
    Either.cond(v.seq >= 1L && v.seq <= JsonConventions.maxSafeInteger,
      v, "Invalid event sequence")
  given Encoder[EventEnvelope] =
    JsonConventions.checkedEncoder(deriveEncoder[EventEnvelope], checked)
  given Decoder[EventEnvelope] =
    given Decoder[Long] = JsonConventions.safeLong(1L)
    JsonConventions.closedRecord(ConfiguredDecoder.derived[EventEnvelope]).emap(checked)
  given Schema[EventEnvelope] = Schema.derived[EventEnvelope].modify(_.seq)(
    _.validate(Validator.min(1L)).validate(Validator.max(JsonConventions.maxSafeInteger)))
