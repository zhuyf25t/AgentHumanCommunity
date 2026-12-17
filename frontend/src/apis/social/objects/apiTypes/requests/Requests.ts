// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { InvitationSchema, deliveredInvitations } from '../../invitations/Invitation'
import { MissedRequestSchema } from './MissedRequest'

export const RequestsSchema = z.object({
  missed: z.array(MissedRequestSchema).readonly(),
  pending: z.array(InvitationSchema).readonly(),
  queued: z.number().finite().int().min(0).max(2147483647)
}).strict().refine(v => deliveredInvitations(v.pending) && v.pending.every(i => i.to === v.pending[0]?.to))
export type Requests = z.output<typeof RequestsSchema>
