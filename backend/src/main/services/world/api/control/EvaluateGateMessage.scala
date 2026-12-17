package services.world.api

import cats.effect.IO
import services.identity.objects.ActorKind
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}
import services.world.objects.*

/** 算出所有暂停托管的原因。 */
final case class EvaluateGateMessage(presence: Presence, now: Timestamp, rules: GameRules)
    extends APIMessage[Either[CommandError, AgentGate]]:
  override def plan(connection: Connection): IO[Either[CommandError, AgentGate]] =
    IO.defer {
      val offline = presence.agentLastSeen.forall(seen =>
        !now.isBefore(seen.plusSeconds(rules.agentTimeoutSec.toLong)))
      val manual = presence.delegation == ActorKind.Human ||
        presence.manualUntil.exists(until => now.isBefore(until))
      val reasons = Blocker.ordered.filter {
        case Blocker.AgentOffline => offline
        case Blocker.HumanControl => manual
      }
      IO.fromEither(AgentGate.checked(AgentGate(presence, reasons))
        .left.map(reason => new IllegalStateException(reason)))
        .map(gate => Right(gate))
    }
