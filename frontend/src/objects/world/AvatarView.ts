// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../identity/AccountId'
import { ControllerSchema } from './Controller'
import { FacingSchema } from './Facing'
import { SceneIdSchema } from './SceneId'
import { TileSchema } from './Tile'

export const AvatarViewSchema = z.object({
  accountId: AccountIdSchema,
  controller: ControllerSchema,
  facing: FacingSchema,
  scene: SceneIdSchema,
  tile: TileSchema
}).strict().readonly()
export type AvatarView = z.output<typeof AvatarViewSchema>
