import type {Failure} from '../../../../platform/http/Failure'
import {describeFailure} from '../../../../platform/http/describeFailure'
import type {LiveWorld} from '../../../../features/world/objects/LiveWorld'
import type {WorldControl} from '../../objects/WorldControl'
import {hasManualControl, movingAvatar} from '../../../../features/world/functions/applyServerFrame'
import { type GameRules } from '../../../../apis/world/objects/GameRules'
import { type AgentGate } from '../../../../apis/world/objects/control/AgentGate'

export function worldControl(live: LiveWorld, nowMs: number): WorldControl {
  if (!live.gate) return {role:null, delegation:null, avatar:null, away:true, canTravel:false, canMove:false}
  const delegation = live.gate.presence.delegation
  const avatar = live.self?.avatar ?? null
  if (!hasManualControl(live, nowMs)) {
    return {role:live.connection.role, delegation, avatar, away:false, canTravel:false, canMove:false}
  }
  const human = movingAvatar(live,nowMs)
  if (human) return {role:'Pilot',delegation,avatar:human,away:false,canTravel:true,canMove:true}
  return {role:'Pilot',delegation,avatar,away:false,canTravel:true,canMove:false}
}

export function gateLines(gate: AgentGate | null, rules: GameRules | null): readonly string[] {
  if (!gate) return []
  return gate.blockers.map(reason => {
    switch (reason) {
      case 'AgentOffline': return rules
        ? 'Agent 离线超过 ' + rules.agentTimeoutSec + ' 秒，请恢复宿主连接。'
        : 'Agent 离线，请恢复宿主连接。'
      case 'HumanControl': return '本人操作中，Agent 已暂停。'
      default: return reason satisfies never
    }
  })
}

export function delegationFailure(failure: Failure): string {
  if (failure.kind === 'command') {
    const e = failure.error
    if (e.kind === 'Forbidden' && e.reason === 'humanOnly') return '仅本人可以切换托管。'
    if (e.kind === 'Conflict' && e.reason === 'staleWorld') return '场景已变化，请重新确认。'
  }
  return describeFailure(failure)
}
