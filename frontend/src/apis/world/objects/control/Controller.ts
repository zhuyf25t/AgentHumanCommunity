// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { HpSchema } from '../avatars/Hp'

export const ControllerSchema = z.union([
  z.object({
    hp: HpSchema,
    kind: z.literal("Agent")
  }).strict(),
  z.object({
    kind: z.literal("Human")
  }).strict()
]).readonly()
export type Controller = z.output<typeof ControllerSchema>
