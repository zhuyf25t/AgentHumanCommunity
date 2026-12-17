// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { SceneIdSchema } from '../../campus/SceneId'
import { TileSchema } from '../../Tile'

export const PortalBriefSchema = z.object({
  destination: SceneIdSchema,
  entrance: TileSchema
}).strict()
export type PortalBrief = z.output<typeof PortalBriefSchema>
