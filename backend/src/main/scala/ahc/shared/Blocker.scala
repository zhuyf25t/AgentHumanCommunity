package ahc.shared

import ahc.shared.JsonConventions.given
import io.circe.derivation.ConfiguredEnumCodec
import sttp.tapir.Schema

/** Agent 活动闸门的阻断原因（README §2.2、§7.4）。三个条件相互独立，可以同时成立。
  * 放在 shared：它同时出现在全局错误 `CommandError.Paused` 与世界模块的 `AgentGate` 中。
  */
enum Blocker derives ConfiguredEnumCodec: // [FROZEN]
  case NoWorldPage  // 没有任何 WorldPage 连接存活，且宽限期已过
  case AgentOffline // Agent 凭证超过 agentTimeoutSec 没有任何请求
  case HumanControl // 托管设置为 Human（人类接管）

object Blocker:
  given Schema[Blocker] = Schema.derivedEnumeration[Blocker].defaultStringBased
