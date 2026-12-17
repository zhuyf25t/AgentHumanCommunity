// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AuthorSchema } from './Author'
import { ConversationIdSchema } from '../ConversationId'
import { MessageBodySchema } from './MessageBody'
import { RiskFlagSchema } from './RiskFlag'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const MessageSchema = z.object({
  author: AuthorSchema,
  body: MessageBodySchema,
  conversation: ConversationIdSchema,
  flags: z.array(RiskFlagSchema).readonly(),
  sentAt: TimestampSchema,
  seq: z.number().finite().int().min(1).max(9007199254740991).brand<"MessageSeq">().brand<'PostedMessageSeq'>()
}).strict()
export type Message = z.output<typeof MessageSchema>
