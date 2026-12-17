// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ConversationIdSchema } from '../ConversationId'
import { MessageSeqSchema } from '../MessageSeq'

export const ClearResultSchema = z.object({
  clearedTo: MessageSeqSchema,
  conversation: ConversationIdSchema
}).strict()
export type ClearResult = z.output<typeof ClearResultSchema>
