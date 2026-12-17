// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { OpennessSchema } from './Openness'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const CirclePhaseSchema = z.union([
  z.object({
    deadline: TimestampSchema,
    kind: z.literal("Forming")
  }).strict(),
  z.object({
    expiresAt: TimestampSchema,
    kind: z.literal("Proposed")
  }).strict(),
  z.object({
    kind: z.literal("Settled"),
    openness: OpennessSchema
  }).strict(),
  z.object({
    kind: z.literal("Dissolved")
  }).strict()
])
export type CirclePhase = z.output<typeof CirclePhaseSchema>
