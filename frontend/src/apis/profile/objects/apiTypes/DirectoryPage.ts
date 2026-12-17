// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { HandleSchema } from '../../../identity/objects/Handle'
import { PlayerCardSchema } from '../PlayerCard'

export const DirectoryPageSchema = z.object({
  cards: z.array(PlayerCardSchema).max(20).readonly(),
  next: HandleSchema.optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).refine((v): v is typeof v & (
    | { next?: never }
    | { cards: { readonly length: 20 }; next: NonNullable<typeof v.next> }
  ) => v.cards.every((card, i) => i === 0 || (v.cards[i - 1]?.handle ?? '') < card.handle) &&
    new Set(v.cards.map(card => card.accountId)).size === v.cards.length &&
    (v.next === undefined || v.cards.length === 20 && v.cards[19]?.handle === v.next))
export type DirectoryPage = z.output<typeof DirectoryPageSchema>
