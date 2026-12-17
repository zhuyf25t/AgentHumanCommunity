// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'
import { GroupIdSchema } from '../../groups/GroupId'

export const GroupInviteRequestSchema = z.object({
  group: GroupIdSchema,
  to: AccountIdSchema
}).strict()
export type GroupInviteRequest = z.output<typeof GroupInviteRequestSchema>
