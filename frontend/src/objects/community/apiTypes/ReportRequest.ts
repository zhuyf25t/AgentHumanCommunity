// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../identity/AccountId'
import { GlobalLineIdSchema } from '../GlobalLineId'

export const ReportRequestSchema = z.union([
  z.object({
    account: AccountIdSchema,
    reason: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 })
  }).strict().transform((v): typeof v & { lineId?: never } => v),
  z.object({
    lineId: GlobalLineIdSchema,
    reason: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 })
  }).strict().transform((v): typeof v & { account?: never } => v)
])
export type ReportRequest = z.output<typeof ReportRequestSchema>
