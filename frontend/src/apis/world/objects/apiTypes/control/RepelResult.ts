// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../../identity/objects/AccountId'
import { AvatarViewSchema } from '../../avatars/AvatarView'

export const RepelResultSchema = z.union([
  z.object({
    avatar: AvatarViewSchema.refine((a): a is typeof a & {
      readonly controller: Extract<typeof a.controller, { kind: 'Agent' }>
    } => a.controller.kind === 'Agent' && a.controller.hp > 0),
    kind: z.literal("InScene")
  }).strict(),
  z.object({
    kind: z.literal("ReturnedToAtlas"),
    target: AccountIdSchema
  }).strict()
]).readonly()
export type RepelResult = z.output<typeof RepelResultSchema>
