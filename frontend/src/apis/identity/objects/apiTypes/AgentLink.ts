// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const AgentLinkSchema = z.union([
  z.object({
    paired: z.literal(false)
  }).strict().transform((v): typeof v & { pairedAt?: never } => v),
  z.object({
    paired: z.literal(true),
    pairedAt: TimestampSchema
  }).strict()
])
export type AgentLink = z.output<typeof AgentLinkSchema>
