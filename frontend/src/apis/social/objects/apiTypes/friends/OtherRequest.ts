// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'

export const OtherRequestSchema = z.object({
  other: AccountIdSchema
}).strict()
export type OtherRequest = z.output<typeof OtherRequestSchema>
