// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CardAboutSchema } from './fields/CardAbout'
import { CardBioSchema } from './fields/CardBio'
import { DisplayNameSchema } from './fields/DisplayName'
import { InterestTagSchema } from './fields/InterestTag'

const FieldChangeOptionCardAboutSchema = z.object({
  after: CardAboutSchema.optional(),
  before: CardAboutSchema.optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).refine(v => v.before !== v.after)

const FieldChangeCardBioSchema = z.object({
  after: CardBioSchema,
  before: CardBioSchema
}).strict().refine(v => v.before !== v.after)

const FieldChangeDisplayNameSchema = z.object({
  after: DisplayNameSchema,
  before: DisplayNameSchema
}).strict().refine(v => v.before !== v.after)

const FieldChangeListInterestTagSchema = z.object({
  after: z.array(InterestTagSchema).max(8).readonly().refine(xs => new Set(xs).size === xs.length),
  before: z.array(InterestTagSchema).max(8).readonly().refine(xs => new Set(xs).size === xs.length)
}).strict().refine(v => v.before.length !== v.after.length || v.before.some((t, i) => v.after[i] !== t))

export const CardPatchSchema = z.object({
  about: FieldChangeOptionCardAboutSchema.optional(),
  bio: FieldChangeCardBioSchema.optional(),
  displayName: FieldChangeDisplayNameSchema.optional(),
  tags: FieldChangeListInterestTagSchema.optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).refine(v => Object.keys(v).length > 0)
export type CardPatch = z.output<typeof CardPatchSchema>
