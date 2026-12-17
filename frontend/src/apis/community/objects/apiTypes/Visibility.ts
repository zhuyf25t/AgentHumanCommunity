// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const VisibilitySchema = z.object({
  invisible: z.boolean()
}).strict()
export type Visibility = z.output<typeof VisibilitySchema>
