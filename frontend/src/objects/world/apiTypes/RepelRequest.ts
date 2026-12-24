// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../identity/AccountId'
import { AvatarRevisionSchema } from '../AvatarRevision'

export const RepelRequestSchema = z.object({
  expected: AvatarRevisionSchema,
  target: AccountIdSchema
}).strict()
export type RepelRequest = z.output<typeof RepelRequestSchema>
