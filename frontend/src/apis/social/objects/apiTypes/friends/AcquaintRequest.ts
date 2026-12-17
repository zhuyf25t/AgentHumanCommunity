// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'
import { IdempotencyKeySchema } from '../../../../system/objects/IdempotencyKey'
import { MessageBodySchema } from '../../../../chat/objects/messages/MessageBody'

export const AcquaintRequestSchema = z.object({
  key: IdempotencyKeySchema,
  opening: MessageBodySchema.optional(),
  to: AccountIdSchema
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined))
export type AcquaintRequest = z.output<typeof AcquaintRequestSchema>
