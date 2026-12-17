// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { TileSchema } from '../../Tile'
import { WorldRevisionSchema } from '../../WorldRevision'

export const TeleportRequestSchema = z.object({
  expected: WorldRevisionSchema,
  target: TileSchema
}).strict().brand<"TeleportRequest">()
export type TeleportRequest = z.output<typeof TeleportRequestSchema>
