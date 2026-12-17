// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ChannelNameSchema } from '../../ChannelName'
import { CircleIdSchema } from '../../circles/CircleId'

export const SaveAsGroupRequestSchema = z.object({
  circle: CircleIdSchema,
  name: ChannelNameSchema
}).strict().brand<"SaveAsGroupRequest">()
export type SaveAsGroupRequest = z.output<typeof SaveAsGroupRequestSchema>
