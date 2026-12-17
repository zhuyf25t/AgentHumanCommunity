// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { ConversationIdSchema } from '../../../chat/objects/ConversationId'
import { FriendTierSchema } from './FriendTier'
import { PromoteProgressSchema } from './PromoteProgress'

export const FriendshipSchema = z.object({
  conversation: ConversationIdSchema,
  other: AccountIdSchema,
  progress: PromoteProgressSchema.optional(),
  tier: FriendTierSchema
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined))
export type Friendship = z.output<typeof FriendshipSchema>
