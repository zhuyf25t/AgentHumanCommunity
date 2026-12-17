// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { GameRulesSchema } from '../../GameRules'
import { MapMetaSchema } from '../../campus/MapMeta'
import { ReleaseIdSchema } from '../../../../system/objects/ReleaseId'

export const WorldInfoSchema = z.object({
  maps: z.array(MapMetaSchema).readonly(),
  release: ReleaseIdSchema,
  rules: GameRulesSchema
}).strict().refine(v => new Set(v.maps.map(m => m.scene)).size === v.maps.length)
export type WorldInfo = z.output<typeof WorldInfoSchema>
