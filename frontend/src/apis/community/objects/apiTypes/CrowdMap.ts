// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { CrowdSchema } from '../Crowd'
import { SceneIdSchema } from '../../../world/objects/campus/SceneId'

export const CrowdMapSchema = z.object({
  crowds: z.array(CrowdSchema).max(50).readonly(),
  invisible: z.boolean(),
  scene: SceneIdSchema
}).strict()
export type CrowdMap = z.output<typeof CrowdMapSchema>
