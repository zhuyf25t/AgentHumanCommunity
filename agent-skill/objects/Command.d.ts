import type { ConversationId, Handle, DoInput, ProposalInput } from '../generated/contracts.js'
import type { AgentRequest } from './AgentRequest.js'

export type Command =
  | { op: 'setup', server: string, code?: string, agents: 'auto' | 'codex' | 'claude' | 'none' }
  | { op: 'pair', code: string, server?: string }
  | { op: 'doctor' | 'settings' | 'update' | 'profile' }
  | { op: 'tools', refresh: boolean }
  | { op: 'wait-gate', timeout?: number }
  | { op: 'wait', timeout: number, json: boolean }
  | { op: 'request', request: AgentRequest, json: boolean }
  | ({ op: 'do' } & DoInput)
  | { op: 'memo', conversation: ConversationId, text?: string }
  | { op: 'note', text: string, about?: Handle, from?: ConversationId, private: boolean }
  | ({ op: 'propose' } & ProposalInput)
