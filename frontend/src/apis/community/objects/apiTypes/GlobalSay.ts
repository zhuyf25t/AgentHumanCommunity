// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { GlobalTextSchema } from '../global/GlobalText'

export const GlobalSaySchema = z.object({
  text: GlobalTextSchema
}).strict()
export type GlobalSay = z.output<typeof GlobalSaySchema>
