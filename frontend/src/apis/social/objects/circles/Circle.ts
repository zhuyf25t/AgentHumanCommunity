// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AccountIdSchema } from '../../../identity/objects/AccountId'
import { ChannelNameSchema } from '../ChannelName'
import { CircleIdSchema } from './CircleId'
import { CirclePhaseSchema } from './CirclePhase'
import { ConversationIdSchema } from '../../../chat/objects/ConversationId'
import { SceneIdSchema } from '../../../world/objects/campus/SceneId'
import { TileSchema } from '../../../world/objects/Tile'

export const CircleSchema = z.object({
  center: TileSchema,
  conversation: ConversationIdSchema,
  creator: AccountIdSchema,
  id: CircleIdSchema,
  members: z.array(AccountIdSchema).readonly(),
  name: ChannelNameSchema,
  phase: CirclePhaseSchema,
  scene: SceneIdSchema
}).strict().refine(v => new Set(v.members).size === v.members.length)
export type Circle = z.output<typeof CircleSchema>
