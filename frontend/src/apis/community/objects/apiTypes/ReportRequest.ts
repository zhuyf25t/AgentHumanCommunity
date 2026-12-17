// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { GlobalEpochSchema } from '../global/GlobalEpoch'
import { GlobalSeqSchema } from '../global/GlobalLine'

export const ReportRequestSchema = z.union([
  z.object({
    account: AccountIdSchema,
    reason: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 })
  }).strict().transform((v): typeof v & { epoch?: never; seq?: never } => v),
  z.object({
    epoch: GlobalEpochSchema,
    reason: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 }),
    seq: z.number().finite().int().min(1).max(9007199254740991).pipe(GlobalSeqSchema)
  }).strict().transform((v): typeof v & { account?: never } => v)
])
export type ReportRequest = z.output<typeof ReportRequestSchema>
