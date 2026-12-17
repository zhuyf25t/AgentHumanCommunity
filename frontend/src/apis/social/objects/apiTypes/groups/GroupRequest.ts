// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { GroupIdSchema } from '../../groups/GroupId'

export const GroupRequestSchema = z.object({
  group: GroupIdSchema
}).strict()
export type GroupRequest = z.output<typeof GroupRequestSchema>
