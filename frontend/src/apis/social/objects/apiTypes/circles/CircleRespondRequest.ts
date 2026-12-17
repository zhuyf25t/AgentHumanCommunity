// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CircleIdSchema } from '../../circles/CircleId'

export const CircleRespondRequestSchema = z.object({
  accept: z.boolean(),
  circle: CircleIdSchema
}).strict()
export type CircleRespondRequest = z.output<typeof CircleRespondRequestSchema>
