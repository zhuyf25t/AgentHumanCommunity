// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'
import { FriendInvitationSubjectSchema } from '../../invitations/FriendInvitationSubject'

export const RespondRequestSchema = z.object({
  accept: z.boolean(),
  from: AccountIdSchema,
  subject: FriendInvitationSubjectSchema
}).strict()
export type RespondRequest = z.output<typeof RespondRequestSchema>
