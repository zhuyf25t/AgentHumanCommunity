// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const LanInfoSchema = z.object({
  urls: z.array(z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s))).readonly()
}).strict()
export type LanInfo = z.output<typeof LanInfoSchema>
