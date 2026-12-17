// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { ActorKindSchema } from '../../../identity/objects/ActorKind'

export const AuthorSchema = z.union([
  z.object({
    id: AccountIdSchema,
    kind: z.literal("Player"),
    via: ActorKindSchema
  }).strict(),
  z.object({
    kind: z.literal("System")
  }).strict()
])
export type Author = z.output<typeof AuthorSchema>
