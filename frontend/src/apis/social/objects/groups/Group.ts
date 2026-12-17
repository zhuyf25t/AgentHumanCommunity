// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { ChannelNameSchema } from '../ChannelName'
import { ConversationIdSchema } from '../../../chat/objects/ConversationId'
import { GroupIdSchema } from './GroupId'
import { GroupPhaseSchema } from './GroupPhase'

export const GroupSchema = z.object({
  conversation: ConversationIdSchema,
  id: GroupIdSchema,
  members: z.array(AccountIdSchema).max(50).readonly(),
  name: ChannelNameSchema,
  owner: AccountIdSchema,
  phase: GroupPhaseSchema
}).strict().refine(v =>
    new Set(v.members).size === v.members.length &&
    (v.members.length === 0 || v.members.includes(v.owner)) &&
    (v.phase.kind !== 'Voting' || v.members.length > 0 && v.phase.needed <= 50) &&
    (v.phase.kind !== 'Active' || v.members.length >= 3))
export type Group = z.output<typeof GroupSchema>
