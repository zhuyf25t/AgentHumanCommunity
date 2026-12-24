// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CardAboutSchema } from './CardAbout'
import { CardBioSchema } from './CardBio'
import { DisplayNameSchema } from './DisplayName'
import { InterestTagSchema } from './InterestTag'
import { SkinIdSchema } from './SkinId'

export const CardFaceSchema = z.object({
  about: CardAboutSchema.optional(),
  bio: CardBioSchema,
  displayName: DisplayNameSchema,
  skinId: SkinIdSchema,
  tags: z.array(InterestTagSchema).max(8).readonly().refine(xs => new Set(xs).size === xs.length)
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined))
export type CardFace = z.output<typeof CardFaceSchema>
