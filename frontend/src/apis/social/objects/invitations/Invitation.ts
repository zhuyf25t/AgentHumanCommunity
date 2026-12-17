// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { InvitationSubjectSchema } from './InvitationSubject'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const InvitationSchema = z.object({
  expiresAt: TimestampSchema.optional(),
  from: AccountIdSchema,
  subject: InvitationSubjectSchema,
  to: AccountIdSchema
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).refine((v): v is typeof v & (
    | { subject: Extract<typeof v.subject, { kind: 'ToCircle' }>; expiresAt?: never }
    | { subject: Exclude<typeof v.subject, { kind: 'ToCircle' }> }
  ) => v.from !== v.to && (v.subject.kind !== 'ToCircle' || v.expiresAt === undefined))
export type Invitation = z.output<typeof InvitationSchema>

export function deliveredInvitations(items: readonly Invitation[]): boolean {
  const seen = new Set<string>()
  for (const item of items) {
    const sub = item.subject
    if ((sub.kind === 'Acquaint' || sub.kind === 'Promote') && !item.expiresAt) return false
    const id = sub.kind === 'ToCircle' ? sub.circle : sub.kind === 'ToGroup' ? sub.group : item.from
    const key = [item.to, sub.kind, id].join('/')
    if (seen.has(key)) return false
    seen.add(key)
  }
  return true
}
