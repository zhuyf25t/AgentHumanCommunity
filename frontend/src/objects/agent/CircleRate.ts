// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const CircleRateSchema = z.number().finite().int().min(0).max(10).brand<"CircleRate">()
export type CircleRate = z.output<typeof CircleRateSchema>

export const circleRateBounds = Object.freeze({ min: 0, max: 10 })
