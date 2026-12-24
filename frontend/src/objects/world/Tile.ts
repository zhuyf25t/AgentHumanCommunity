// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const TileSchema = z.object({
  x: z.number().finite().int().min(-2147483648).max(2147483647),
  y: z.number().finite().int().min(-2147483648).max(2147483647)
}).strict().readonly().brand<"Tile">()
export type Tile = z.output<typeof TileSchema>
