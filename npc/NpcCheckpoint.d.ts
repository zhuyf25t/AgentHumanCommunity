import type { Handle, MessageSeq } from '../agent-skill/generated/contracts.js'
import type { AgentRequest } from '../agent-skill/objects/AgentRequest.js'
import type { DeliveryPoint } from '../agent-skill/receipt.mjs'
import type { NpcChoice } from './NpcChoice.js'

export type NpcCheckpoint = Readonly<{
  position: DeliveryPoint | null
  greetedAt: Readonly<Partial<Record<Handle, number>>>
  pending?: Readonly<{
    choice: NpcChoice | Extract<AgentRequest, { tool: 'world.enter' }>
    sourceSeq?: MessageSeq
    startedAtMs: number
  }>
}>
