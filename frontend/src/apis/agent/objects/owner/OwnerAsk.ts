// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AskIdSchema } from './AskId'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const OwnerAskSchema = z.object({
  askedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  id: AskIdSchema,
  options: z.array(z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => { const n = Array.from(s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).length; return n >= 1 && n <= 20 })).min(2).max(4).readonly().refine(xs => new Set(xs.map(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, ''))).size === xs.length),
  question: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => { const n = Array.from(s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).length; return n >= 1 && n <= 140 })
}).strict().refine(v => Date.parse(v.askedAt) < Date.parse(v.expiresAt))
export type OwnerAsk = z.output<typeof OwnerAskSchema>
