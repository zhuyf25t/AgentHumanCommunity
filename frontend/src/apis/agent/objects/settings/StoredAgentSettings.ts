// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AgentSettingsSchema } from './AgentSettings'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const StoredAgentSettingsSchema = z.object({
  settings: AgentSettingsSchema,
  updatedAt: TimestampSchema
}).strict()
export type StoredAgentSettings = z.output<typeof StoredAgentSettingsSchema>
