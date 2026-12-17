// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CardPatchSchema } from '../../../../profile/objects/CardPatch'

export const CardProposalRequestSchema = z.object({
  note: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 }),
  patch: CardPatchSchema
}).strict()
export type CardProposalRequest = z.output<typeof CardProposalRequestSchema>
