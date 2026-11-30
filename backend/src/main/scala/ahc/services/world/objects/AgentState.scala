package ahc.services.world.objects

import ahc.services.world.objects.WorldTypes.Hp
import ahc.shared.SharedTypes.Timestamp

import java.time.Duration

/** Agent 托管中的角色才有的内部状态。 */
final case class AgentState(hp: Hp, hpAt: Timestamp)
object AgentState:
  private val millisPerMinute = 60000L

  /** 恢复整数 HP，只消耗对应的时间；达到上限时将结算时间更新为 now。 */
  def settle(s: AgentState, now: Timestamp, rules: GameRules): AgentState =
    val regen = rules.hpRegenPerMin.value
    val missing = rules.hpMax.value - s.hp.value
    if missing <= 0 then AgentState(rules.hpMax, now)
    else if regen == 0 || now.isBefore(s.hpAt) then s
    else
      val elapsed = Duration.between(s.hpAt.instant, now.instant)
      val millisToCap = (missing * millisPerMinute + regen - 1) / regen
      if elapsed.compareTo(Duration.ofMillis(millisToCap)) >= 0 then AgentState(rules.hpMax, now)
      else
        val gained = elapsed.toMillis * regen / millisPerMinute
        val usedMillis = gained * millisPerMinute / regen
        AgentState(Hp(s.hp.value + gained.toInt), Timestamp.fromInstant(s.hpAt.instant.plusMillis(usedMillis)))
