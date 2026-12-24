// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TimestampSchema } from '../system/Timestamp'

export const CirclePhaseSchema = z.union([
  z.object({
    expiresAt: TimestampSchema,
    kind: z.literal("Proposed")
  }).strict(),
  z.object({
    kind: z.literal("Dissolved")
  }).strict(),
  z.object({
    kind: z.literal("Settled")
  }).strict()
])
export type CirclePhase = z.output<typeof CirclePhaseSchema>
