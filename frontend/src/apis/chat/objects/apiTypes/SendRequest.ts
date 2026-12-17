// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ConversationIdSchema } from '../ConversationId'
import { IdempotencyKeySchema } from '../../../system/objects/IdempotencyKey'
import { MessageBodySchema } from '../messages/MessageBody'

export const SendRequestSchema = z.object({
  body: MessageBodySchema,
  conversation: ConversationIdSchema,
  key: IdempotencyKeySchema
}).strict()
export type SendRequest = z.output<typeof SendRequestSchema>
