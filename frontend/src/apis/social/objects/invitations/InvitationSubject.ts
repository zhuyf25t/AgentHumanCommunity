// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CircleIdSchema } from '../circles/CircleId'
import { GroupIdSchema } from '../groups/GroupId'

export const InvitationSubjectSchema = z.union([
  z.object({
    kind: z.literal("Acquaint")
  }).strict(),
  z.object({
    circle: CircleIdSchema,
    kind: z.literal("ToCircle")
  }).strict(),
  z.object({
    group: GroupIdSchema,
    kind: z.literal("ToGroup")
  }).strict(),
  z.object({
    kind: z.literal("Promote")
  }).strict()
])
export type InvitationSubject = z.output<typeof InvitationSubjectSchema>
