package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{ActorKind}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class AgentGate(presence: Presence, blockers: List[Blocker])

object AgentGate:
  private[services] def checked(v: AgentGate): Either[String, AgentGate] =
    val p = v.presence
    val reasons = v.blockers
    Either.cond(
      Blocker.canonical(reasons) &&
      (p.agentLastSeen.isDefined || reasons.contains(Blocker.AgentOffline)) &&
      (p.delegation != ActorKind.Human || reasons.contains(Blocker.HumanControl)),
      v, "Inconsistent agent gate")

  given Encoder[AgentGate] =
    JsonConventions.checkedEncoder(deriveEncoder[AgentGate], checked)
  given Decoder[AgentGate] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[AgentGate]).emap(checked)
  given Schema[AgentGate] = Schema.derived[AgentGate]
      .modify(_.blockers)(_.validate(Validator.maxSize(Blocker.ordered.size)))
