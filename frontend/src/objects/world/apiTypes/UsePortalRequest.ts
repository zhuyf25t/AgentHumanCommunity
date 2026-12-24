// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AvatarRevisionSchema } from '../AvatarRevision'
import { TileSchema } from '../Tile'

export const UsePortalRequestSchema = z.object({
  entrance: TileSchema,
  expected: AvatarRevisionSchema
}).strict()
export type UsePortalRequest = z.output<typeof UsePortalRequestSchema>
