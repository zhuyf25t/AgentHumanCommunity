// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { CircleSchema } from '../circles/Circle'
import { FriendshipSchema } from '../friends/Friendship'
import { GroupSchema } from '../groups/Group'
import { InvitationSchema, deliveredInvitations } from '../invitations/Invitation'

export const RelationsSchema = z.object({
  blocked: z.array(AccountIdSchema).readonly(),
  circles: z.array(CircleSchema).readonly(),
  friends: z.array(FriendshipSchema).readonly(),
  groups: z.array(GroupSchema).readonly(),
  incoming: z.array(InvitationSchema).readonly(),
  outgoing: z.array(InvitationSchema).readonly()
}).strict().refine(v => deliveredInvitations([...v.incoming, ...v.outgoing]) &&
    new Set(v.blocked).size === v.blocked.length &&
    new Set(v.friends.map(f => f.other)).size === v.friends.length &&
    v.friends.every(f => (f.tier.kind === 'Temporary') === (f.progress !== undefined)))
export type Relations = z.output<typeof RelationsSchema>
