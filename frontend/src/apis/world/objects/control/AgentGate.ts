// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { BlockerSchema } from './Blocker'
import { PresenceSchema } from './Presence'

export const AgentGateSchema = z.object({
  blockers: z.array(BlockerSchema).max(2).readonly().refine(xs => xs.length !== 2 || xs[0] === 'AgentOffline' && xs[1] === 'HumanControl'),
  presence: PresenceSchema
}).strict().refine(v =>
    (v.presence.agentLastSeen !== undefined || v.blockers.includes('AgentOffline')) &&
    (v.presence.delegation !== 'Human' || v.blockers.includes('HumanControl'))).readonly()
export type AgentGate = z.output<typeof AgentGateSchema>
