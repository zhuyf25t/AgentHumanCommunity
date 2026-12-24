// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const CardProposalIdSchema = z.string().uuid().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.toLowerCase()).brand<"CardProposalId">()
export type CardProposalId = z.output<typeof CardProposalIdSchema>
