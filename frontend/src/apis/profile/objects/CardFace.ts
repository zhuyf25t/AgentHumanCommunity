// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CampusIdentitySchema } from './fields/CampusIdentity'
import { CardAboutSchema } from './fields/CardAbout'
import { CardBioSchema } from './fields/CardBio'
import { CollegeSchema } from './fields/College'
import { DisplayNameSchema } from './fields/DisplayName'
import { InterestTagSchema } from './fields/InterestTag'
import { SkinIdSchema } from './skins/SkinId'

export const CardFaceSchema = z.object({
  about: CardAboutSchema.optional(),
  bio: CardBioSchema,
  campusIdentity: CampusIdentitySchema.optional(),
  college: CollegeSchema.optional(),
  displayName: DisplayNameSchema,
  skinId: SkinIdSchema,
  tags: z.array(InterestTagSchema).max(8).readonly().refine(xs => new Set(xs).size === xs.length)
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined))
export type CardFace = z.output<typeof CardFaceSchema>
