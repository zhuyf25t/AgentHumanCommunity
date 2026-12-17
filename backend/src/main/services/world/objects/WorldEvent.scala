package services.world.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

enum WorldEvent:
  case Repelled(target: AccountId, by: AccountId, hp: Hp)
  case ControlChanged(account: AccountId, controller: Option[Controller])
  case GateChanged(account: AccountId, gate: AgentGate)

object WorldEvent:
  private[services] def checked(v: WorldEvent): Either[String, WorldEvent] =
    v match
      case Repelled(target, by, _) =>
        Either.cond(target != by, v, "Self repel is invalid")
      case ControlChanged(_, _) | GateChanged(_, _) => Right(v)

  given Encoder[WorldEvent] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(ConfiguredEncoder.derived[WorldEvent]), checked)
  given Decoder[WorldEvent] =
    JsonConventions.rejectNullFields(ConfiguredDecoder.derived[WorldEvent]).emap(checked)
  given Schema[WorldEvent] = Schema.derived[WorldEvent]
