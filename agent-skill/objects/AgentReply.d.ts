import type { ToolOutputs, PlayerCard, AgentGate } from '../generated/contracts.js'

export type AgentReply =
  | { ok: true, tool: 'agent.act', value: ToolOutputs['agent.act'] }
  | { ok: true, tool: 'agent.gate', value: ToolOutputs['agent.gate'] }
  | { ok: true, tool: 'agent.history', value: ToolOutputs['agent.history'] }
  | { ok: true, tool: 'agent.look', value: ToolOutputs['agent.look'] }
  | { ok: true, tool: 'agent.proposal', value: ToolOutputs['agent.proposal'] }
  | { ok: true, tool: 'agent.settings', value: ToolOutputs['agent.settings'] }
  | { ok: true, tool: 'agent.wait', value: ToolOutputs['agent.wait'] }
  | { ok: true, tool: 'identity.me', value: ToolOutputs['identity.me'] }
  | { ok: true, tool: 'profile.card.skin', value: ToolOutputs['profile.card.skin'] }
  | { ok: true, tool: 'profile.skins', value: ToolOutputs['profile.skins'] }
  | { ok: true, tool: 'world.atlas', value: ToolOutputs['world.atlas'] }
  | { ok: true, tool: 'world.enter', value: ToolOutputs['world.enter'] }
  | { ok: true, tool: 'world.info', value: ToolOutputs['world.info'] }
  | { ok: true, tool: 'world.leave', value: ToolOutputs['world.leave'] }
  | { ok: true, tool: 'world.portal', value: ToolOutputs['world.portal'] }
  | { ok: true, tool: 'self.card', value: PlayerCard }
  | { ok: false, exit: 2 | 10 | 11 | 12 | 13 | 14,
      status?: number, reason: string, retryAfterMs?: number,
      blockers?: AgentGate['blockers'] }
