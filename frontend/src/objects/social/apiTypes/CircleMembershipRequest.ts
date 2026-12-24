// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CircleIdSchema } from '../CircleId'

export const CircleMembershipRequestSchema = z.object({
  circle: CircleIdSchema
}).strict()
export type CircleMembershipRequest = z.output<typeof CircleMembershipRequestSchema>
