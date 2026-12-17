// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'
import { InvitationSubjectSchema } from '../../invitations/InvitationSubject'

export const DismissMissedRequestSchema = z.object({
  from: AccountIdSchema,
  subject: InvitationSubjectSchema
}).strict()
export type DismissMissedRequest = z.output<typeof DismissMissedRequestSchema>
