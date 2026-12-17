// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CircleIdSchema } from '../../circles/CircleId'
import { OpennessSchema } from '../../circles/Openness'

export const CircleOpennessRequestSchema = z.object({
  circle: CircleIdSchema,
  openness: OpennessSchema
}).strict()
export type CircleOpennessRequest = z.output<typeof CircleOpennessRequestSchema>
