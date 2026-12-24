// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../identity/AccountId'
import { GlobalLineIdSchema } from './GlobalLineId'
import { GlobalTextSchema } from './GlobalText'
import { HandleSchema } from '../identity/Handle'
import { TimestampSchema } from '../system/Timestamp'

export const GlobalLineSchema = z.object({
  at: TimestampSchema,
  from: AccountIdSchema,
  handle: HandleSchema,
  id: GlobalLineIdSchema,
  text: GlobalTextSchema
}).strict()
export type GlobalLine = z.output<typeof GlobalLineSchema>
