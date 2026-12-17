// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TimestampSchema } from '../../../../system/objects/Timestamp'

export const MoveTicketSchema = z.object({
  arriveAt: TimestampSchema,
  steps: z.number().finite().int().min(0).max(2147483647)
}).strict()
export type MoveTicket = z.output<typeof MoveTicketSchema>
