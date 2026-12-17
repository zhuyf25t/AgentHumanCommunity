// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CircleIdSchema } from '../../../social/objects/circles/CircleId'
import { GroupIdSchema } from '../../../social/objects/groups/GroupId'

export const ConversationKindSchema = z.union([
  z.object({
    circle: CircleIdSchema,
    kind: z.literal("InCircle")
  }).strict(),
  z.object({
    group: GroupIdSchema,
    kind: z.literal("InGroup")
  }).strict(),
  z.object({
    kind: z.literal("Direct")
  }).strict()
])
export type ConversationKind = z.output<typeof ConversationKindSchema>
