// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { MessageSchema } from './messages/Message'

export const ChatEventSchema = z.object({
  kind: z.literal("Posted"),
  message: MessageSchema
}).strict()
export type ChatEvent = z.output<typeof ChatEventSchema>
