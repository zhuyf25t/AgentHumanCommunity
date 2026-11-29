package ahc.services.world.objects

import ahc.services.identity.objects.ActorKind
import ahc.shared.Blocker
import ahc.shared.SharedTypes.*
import ahc.shared.JsonConventions.requiredListSchema
import io.circe.Codec
import sttp.tapir.Schema

/** Agent 活动闸门的三个相互独立的输入（README §2.2）。
  *
  * @param delegation        托管设置：只能由人类在浏览器中修改。Human = 人类接管。
  * @param worldPages        当前存活的 WorldPage WebSocket 连接数（任何 TabRole 都计入）。
  * @param browserGraceUntil worldPages 降为 0 时设为 `now + presenceGraceSec`；有页面连上时清空。
  * @param agentLastSeen     最近一次 Agent 凭证请求的时间（任何端点都算）。
  */
final case class Presence( // [FROZEN]
    delegation: ActorKind,
    worldPages: Int,
    browserGraceUntil: Option[Timestamp],
    agentLastSeen: Option[Timestamp]
) derives Codec.AsObject, Schema

object Presence:
  /** 纯函数：三个条件各自独立判断，可以同时成立。阻断列表为空 ⇔ Agent 可以活动。 */
  def blockers(presence: Presence, now: Timestamp, rules: GameRules): List[Blocker] = // [FROZEN]
    val noWorldPage =
      presence.worldPages == 0 && presence.browserGraceUntil.forall(until => !now.isBefore(until))
    val agentOffline =
      presence.agentLastSeen.forall(seen => !now.isBefore(seen.plusSeconds(rules.agentTimeoutSec.toLong)))
    val humanControl = presence.delegation == ActorKind.Human
    List(
      Option.when(noWorldPage)(Blocker.NoWorldPage),
      Option.when(agentOffline)(Blocker.AgentOffline),
      Option.when(humanControl)(Blocker.HumanControl)
    ).flatten

/** 闸门的对外形态：输入 + 服务器算出的阻断原因。
  * 阻断原因是派生数据，但由服务器给出，前端与 Agent 不需要各自复现计时规则（README §7.0 规则 5 的例外）。
  */
final case class AgentGate(presence: Presence, blockers: List[Blocker]) derives Codec.AsObject, Schema // [FROZEN]
