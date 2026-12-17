// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from './AccountId'
import { EmailSchema } from './Email'
import { HandleSchema } from './Handle'

export const AccountSchema = z.object({
  email: z.string().refine(s => s === s.toLowerCase() && !/^[\x00-\x20]|[\x00-\x20]$/.test(s)).pipe(EmailSchema),
  handle: HandleSchema,
  id: AccountIdSchema
}).strict()
export type Account = z.output<typeof AccountSchema>
