package ahc.services.world.objects

import ahc.services.identity.objects.IdentityTypes.*
import ahc.shared.JsonConventions.given
import io.circe.derivation.ConfiguredCodec
import sttp.tapir.Schema

/** world 模块发布到 EventBus 的事件（README §7.8）。 */
enum WorldEvent derives ConfiguredCodec, Schema: // [FROZEN]
  case Repelled(target: AccountId, by: AccountId, controller: Controller) // 驱赶后目标的新状态
  case ControlChanged(account: AccountId, controller: Option[Controller]) // None = 离开世界
  case GateChanged(account: AccountId, gate: AgentGate)                   // 推送给该账号的所有 WorldPage
