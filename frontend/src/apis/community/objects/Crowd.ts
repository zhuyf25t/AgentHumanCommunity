// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TileSchema } from '../../world/objects/Tile'

export const CrowdSchema = z.object({
  center: TileSchema,
  count: z.number().finite().int().min(1).max(2147483647)
}).strict()
export type Crowd = z.output<typeof CrowdSchema>
