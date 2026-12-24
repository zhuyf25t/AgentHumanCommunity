// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const MpSchema = z.number().finite().min(0).brand<"Mp">()
export type Mp = z.output<typeof MpSchema>
