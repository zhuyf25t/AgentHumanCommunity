// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../identity/objects/AccountId'
import { AgentGateSchema } from './control/AgentGate'
import { ControllerSchema } from './control/Controller'
import { HpSchema } from './avatars/Hp'

export const WorldEventSchema = z.union([
  z.object({
    account: AccountIdSchema,
    controller: ControllerSchema.optional(),
    kind: z.literal("ControlChanged")
  }).strict().refine((v): v is {
    [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
  } => Object.values(v).every(value => value !== undefined)),
  z.object({
    account: AccountIdSchema,
    gate: AgentGateSchema,
    kind: z.literal("GateChanged")
  }).strict(),
  z.object({
    by: AccountIdSchema,
    hp: HpSchema,
    kind: z.literal("Repelled"),
    target: AccountIdSchema
  }).strict().refine(v => v.target !== v.by)
])
export type WorldEvent = z.output<typeof WorldEventSchema>
