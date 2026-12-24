// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const HpSchema = z.number().finite().int().min(0).max(2147483647).brand<"Hp">()
export type Hp = z.output<typeof HpSchema>
