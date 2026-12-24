// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../identity/AccountId'
import { IdempotencyKeySchema } from '../../system/IdempotencyKey'

export const AcquaintRequestSchema = z.object({
  key: IdempotencyKeySchema,
  to: AccountIdSchema
}).strict()
export type AcquaintRequest = z.output<typeof AcquaintRequestSchema>
