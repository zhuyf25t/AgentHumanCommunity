// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { GlobalEpochSchema } from './GlobalEpoch'
import { GlobalTextSchema } from './GlobalText'
import { HandleSchema } from '../../../identity/objects/Handle'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const GlobalSeqSchema = z.number().finite().int().min(1).max(9007199254740991).brand<'GlobalSeq'>()
export type GlobalSeq = z.output<typeof GlobalSeqSchema>

export const GlobalLineSchema = z.object({
  at: TimestampSchema,
  epoch: GlobalEpochSchema,
  from: AccountIdSchema,
  handle: HandleSchema,
  seq: GlobalSeqSchema,
  text: GlobalTextSchema
}).strict()
export type GlobalLine = z.output<typeof GlobalLineSchema>
