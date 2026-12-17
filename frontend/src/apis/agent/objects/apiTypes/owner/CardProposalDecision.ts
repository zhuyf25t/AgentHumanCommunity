// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CardProposalIdSchema } from '../../owner/CardProposalId'

export const CardProposalDecisionSchema = z.object({
  accept: z.boolean(),
  id: CardProposalIdSchema
}).strict()
export type CardProposalDecision = z.output<typeof CardProposalDecisionSchema>
