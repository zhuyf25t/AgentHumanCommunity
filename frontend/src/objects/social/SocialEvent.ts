// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../identity/AccountId'
import { CircleSchema } from './Circle'
import { GroupSchema } from './Group'
import { InvitationSchema } from './Invitation'

export const SocialEventSchema = z.union([
  z.object({
    circle: CircleSchema,
    kind: z.literal("CircleChanged")
  }).strict(),
  z.object({
    a: AccountIdSchema,
    b: AccountIdSchema,
    kind: z.literal("FriendshipChanged")
  }).strict(),
  z.object({
    group: GroupSchema,
    kind: z.literal("GroupChanged")
  }).strict(),
  z.object({
    accepted: z.boolean(),
    invitation: InvitationSchema,
    kind: z.literal("InvitationClosed")
  }).strict(),
  z.object({
    invitation: InvitationSchema,
    kind: z.literal("InvitationSent")
  }).strict()
])
export type SocialEvent = z.output<typeof SocialEventSchema>
