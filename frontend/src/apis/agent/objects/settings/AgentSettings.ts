// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AutoAcceptSchema } from './AutoAccept'
import { CircleRateSchema } from './CircleRate'
import { GreetRateSchema } from './GreetRate'
import { InjectionPolicySchema } from './InjectionPolicy'
import { ReplyScopeSchema } from './ReplyScope'
import { ReportPolicySchema } from './ReportPolicy'
import { TokenBudgetSchema } from './TokenBudget'

export const AgentSettingsSchema = z.object({
  autoAccept: AutoAcceptSchema,
  budget: TokenBudgetSchema,
  circles: CircleRateSchema,
  greets: GreetRateSchema,
  injection: InjectionPolicySchema,
  lightReader: z.boolean(),
  replies: ReplyScopeSchema,
  reports: ReportPolicySchema
}).strict()
export type AgentSettings = z.output<typeof AgentSettingsSchema>

export const agentSettingsDefaults = AgentSettingsSchema.parse({
  "autoAccept": "FriendsOnly",
  "budget": "Standard",
  "circles": 2,
  "greets": 5,
  "injection": "PauseAndAsk",
  "lightReader": true,
  "replies": "FriendsAndCircles",
  "reports": "EachSession"
})
