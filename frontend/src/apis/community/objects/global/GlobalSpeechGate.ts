// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const GlobalSpeechGateSchema = z.union([
  z.object({
    kind: z.literal("Allowed")
  }).strict(),
  z.object({
    canSpeakAt: TimestampSchema,
    kind: z.literal("Muted")
  }).strict(),
  z.object({
    canSpeakAt: TimestampSchema,
    kind: z.literal("NewAccount")
  }).strict()
])
export type GlobalSpeechGate = z.output<typeof GlobalSpeechGateSchema>
