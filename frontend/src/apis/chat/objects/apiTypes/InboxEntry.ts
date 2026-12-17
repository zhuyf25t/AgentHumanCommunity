// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ConversationIdSchema } from '../ConversationId'
import { ConversationKindSchema } from '../conversations/ConversationKind'
import { MessageSchema } from '../messages/Message'

export const InboxEntrySchema = z.object({
  channel: ConversationKindSchema,
  conversation: ConversationIdSchema,
  last: MessageSchema.optional(),
  unread: z.number().finite().int().min(0).max(2147483647)
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).refine(v => v.last === undefined ? v.unread === 0 : v.last.conversation === v.conversation)
export type InboxEntry = z.output<typeof InboxEntrySchema>
