// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CardPatchSchema } from '../../../profile/objects/CardPatch'
import { CardProposalIdSchema } from './CardProposalId'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const CardProposalSchema = z.object({
  createdAt: TimestampSchema,
  id: CardProposalIdSchema,
  note: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => !/^[\x00-\x20]|[\x00-\x20]$/.test(s)).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 }),
  patch: CardPatchSchema
}).strict()
export type CardProposal = z.output<typeof CardProposalSchema>
