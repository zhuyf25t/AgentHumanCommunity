// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const FriendTierSchema = z.union([
  z.object({
    expiresAt: TimestampSchema,
    kind: z.literal("Temporary")
  }).strict(),
  z.object({
    kind: z.literal("Permanent")
  }).strict()
])
export type FriendTier = z.output<typeof FriendTierSchema>
