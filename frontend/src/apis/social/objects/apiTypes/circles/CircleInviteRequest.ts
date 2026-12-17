// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'
import { CircleIdSchema } from '../../circles/CircleId'
import { IdempotencyKeySchema } from '../../../../system/objects/IdempotencyKey'

export const CircleInviteRequestSchema = z.object({
  circle: CircleIdSchema,
  key: IdempotencyKeySchema,
  to: AccountIdSchema
}).strict()
export type CircleInviteRequest = z.output<typeof CircleInviteRequestSchema>
