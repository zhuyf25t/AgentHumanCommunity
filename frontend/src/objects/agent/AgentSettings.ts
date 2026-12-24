// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AutoAcceptSchema } from './AutoAccept'
import { CircleRateSchema } from './CircleRate'
import { GreetRateSchema } from './GreetRate'
import { ReplyScopeSchema } from './ReplyScope'
import { ReportPolicySchema } from './ReportPolicy'

export const AgentSettingsSchema = z.object({
  autoAccept: AutoAcceptSchema,
  circles: CircleRateSchema,
  greets: GreetRateSchema,
  lightReader: z.boolean(),
  replies: ReplyScopeSchema,
  reports: ReportPolicySchema
}).strict()
export type AgentSettings = z.output<typeof AgentSettingsSchema>

export const agentSettingsDefaults = AgentSettingsSchema.parse({
  "autoAccept": "Never",
  "circles": 2,
  "greets": 5,
  "lightReader": true,
  "replies": "FriendsAndCircles",
  "reports": "EachSession"
})
