// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AvatarRevisionSchema } from '../AvatarRevision'
import { TileSchema } from '../Tile'

export const TeleportRequestSchema = z.object({
  expected: AvatarRevisionSchema,
  target: TileSchema
}).strict().brand<"TeleportRequest">()
export type TeleportRequest = z.output<typeof TeleportRequestSchema>
