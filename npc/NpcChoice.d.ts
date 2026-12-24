import type { AgentAction, SceneId, UsePortalRequest } from '../agent-skill/generated/contracts.js'

export type NpcChoice =
  | Readonly<{
      tool: 'agent.act'
      action: Extract<AgentAction, { kind: 'Body' | 'Answer' | 'Say' | 'Acquaint' }>
    }>
  | Readonly<{
      tool: 'world.portal'
      request: UsePortalRequest
      destination: SceneId
    }>
