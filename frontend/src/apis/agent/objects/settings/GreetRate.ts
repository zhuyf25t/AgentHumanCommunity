// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const GreetRateSchema = z.number().finite().int().min(0).max(30).brand<"GreetRate">()
export type GreetRate = z.output<typeof GreetRateSchema>

export const greetRateBounds = Object.freeze({ min: 0, max: 30 })
