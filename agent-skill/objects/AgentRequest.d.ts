import type { ToolInputs, AgentAction, IdempotencyKey } from '../generated/contracts.js'

export type AgentRequest =
  | ({ tool: 'agent.act', key?: never } & ToolInputs['agent.act'])
  | { tool: 'agent.act', key: IdempotencyKey,
      action: Extract<AgentAction, { kind: 'Ask' | 'InviteTo' }> }
  | { tool: 'agent.gate' }
  | ({ tool: 'agent.history' } & ToolInputs['agent.history'])
  | { tool: 'agent.look' }
  | ({ tool: 'agent.proposal' } & ToolInputs['agent.proposal'])
  | { tool: 'agent.settings' }
  | ({ tool: 'agent.wait' } & ToolInputs['agent.wait'])
  | { tool: 'identity.me' }
  | ({ tool: 'profile.card.skin' } & ToolInputs['profile.card.skin'])
  | { tool: 'profile.skins' }
  | { tool: 'world.atlas' }
  | ({ tool: 'world.enter' } & ToolInputs['world.enter'])
  | { tool: 'world.info' }
  | ({ tool: 'world.leave' } & ToolInputs['world.leave'])
  | ({ tool: 'world.portal' } & ToolInputs['world.portal'])
  | { tool: 'self.card' }
