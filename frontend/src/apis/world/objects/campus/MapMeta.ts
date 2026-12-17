// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { SceneIdSchema } from './SceneId'
import { ZoneIdSchema } from './ZoneId'

export const MapMetaSchema = z.object({
  attribution: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)),
  height: z.number().finite().int().min(1).max(2147483647),
  scene: SceneIdSchema,
  tileSizePx: z.number().finite().int().min(1).max(2147483647),
  width: z.number().finite().int().min(1).max(2147483647),
  zoneId: ZoneIdSchema
}).strict()
export type MapMeta = z.output<typeof MapMetaSchema>
