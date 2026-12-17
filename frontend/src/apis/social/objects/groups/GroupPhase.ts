// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const GroupPhaseSchema = z.union([
  z.object({
    kind: z.literal("Active")
  }).strict(),
  z.object({
    kind: z.literal("Dissolved")
  }).strict(),
  z.object({
    deadline: TimestampSchema,
    kind: z.literal("Voting"),
    needed: z.number().finite().int().min(1).max(2147483647)
  }).strict()
])
export type GroupPhase = z.output<typeof GroupPhaseSchema>
