package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class AgentDigest(
  epoch: EventEpoch,
  cursor: Long,
  gap: Boolean,
  events: List[EventEnvelope],
  view: AgentView
)

object AgentDigest:
  private[agent] val windowLimit = 200

  private[agent] def checked(v: AgentDigest): Either[String, AgentDigest] =
    val xs = v.events
    Either.cond(
      v.cursor >= 0L && v.cursor <= JsonConventions.maxSafeInteger &&
      AgentView.checked(v.view).isRight &&
      xs.sizeIs <= windowLimit &&
      xs.forall(e => EventEnvelope.checked(e).isRight &&
        AgentEvent.checked(e.event).isRight && e.seq <= v.cursor) &&
      xs.iterator.zip(xs.iterator.drop(1)).forall { case (a, b) => a.seq < b.seq },
      v, "Invalid event window")

  given Encoder[AgentDigest] =
    JsonConventions.checkedEncoder(deriveEncoder[AgentDigest], checked)
  given Decoder[AgentDigest] =
    given Decoder[Long] = JsonConventions.safeLong(0L)
    JsonConventions.closedRecord(ConfiguredDecoder.derived[AgentDigest]).emap(checked)
  given Schema[AgentDigest] =
    Schema.derived[AgentDigest]
      .modify(_.cursor)(_.validate(Validator.min(0L))
        .validate(Validator.max(JsonConventions.maxSafeInteger)))
      .modify(_.events)(_.validate(Validator.maxSize(windowLimit)))
