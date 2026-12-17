// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ChannelNameSchema } from '../../ChannelName'
import { IdempotencyKeySchema } from '../../../../system/objects/IdempotencyKey'

export const CircleCreateRequestSchema = z.object({
  key: IdempotencyKeySchema,
  name: ChannelNameSchema
}).strict()
export type CircleCreateRequest = z.output<typeof CircleCreateRequestSchema>
