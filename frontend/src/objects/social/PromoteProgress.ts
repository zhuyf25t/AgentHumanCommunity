// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const PromoteProgressSchema = z.object({
  mine: z.number().finite().int().min(0).max(2147483647),
  needed: z.number().finite().int().min(1).max(2147483647),
  theirs: z.number().finite().int().min(0).max(2147483647)
}).strict()
export type PromoteProgress = z.output<typeof PromoteProgressSchema>
