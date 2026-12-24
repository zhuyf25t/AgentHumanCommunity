// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountSchema } from './Account'
import { ActorKindSchema } from './ActorKind'

export const ActorSchema = z.object({
  account: AccountSchema,
  via: ActorKindSchema
}).strict()
export type Actor = z.output<typeof ActorSchema>
