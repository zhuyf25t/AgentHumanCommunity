// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { SkinIdSchema } from './SkinId'

export const SkinSchema = z.object({
  id: SkinIdSchema,
  name: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)),
  series: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s))
}).strict()
export type Skin = z.output<typeof SkinSchema>
