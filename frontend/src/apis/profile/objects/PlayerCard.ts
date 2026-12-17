// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../identity/objects/AccountId'
import { CardFaceSchema } from './CardFace'
import { HandleSchema } from '../../identity/objects/Handle'

export const PlayerCardSchema = z.object({
  accountId: AccountIdSchema,
  face: CardFaceSchema,
  handle: HandleSchema
}).strict()
export type PlayerCard = z.output<typeof PlayerCardSchema>
