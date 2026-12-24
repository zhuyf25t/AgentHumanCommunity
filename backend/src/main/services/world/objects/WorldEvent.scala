package services.world.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

/** 可经实时消息发出的事件。分发层再按受众和控制权限筛选。 */
enum WorldEvent:
  case Repelled(target: AccountId, by: AccountId, hp: Hp)
  case GateChanged(account: AccountId, gate: AgentGate)

object WorldEvent:
  private[services] def checked(v: WorldEvent): Either[String, WorldEvent] =
    v match
      case Repelled(target, by, _) =>
        Either.cond(target != by, v, "Self repel is invalid")
      case GateChanged(_, _) => Right(v)

  given Encoder[WorldEvent] =
    JsonConventions.checkedEncoder(
      ConfiguredEncoder.derived[WorldEvent], checked)
  given Decoder[WorldEvent] =
    ConfiguredDecoder.derived[WorldEvent].emap(checked)
  given Schema[WorldEvent] = Schema.derived[WorldEvent]
