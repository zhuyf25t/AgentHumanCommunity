// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { InvitationSchema } from '../../invitations/Invitation'
import { TimestampSchema } from '../../../../system/objects/Timestamp'

export const MissedRequestSchema = z.object({
  expiredAt: TimestampSchema,
  invitation: InvitationSchema,
  senderVisible: z.boolean()
}).strict()
export type MissedRequest = z.output<typeof MissedRequestSchema>
