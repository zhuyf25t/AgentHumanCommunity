// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const ReportPolicySchema = z.enum(["EachSession","Never","NewPermanentOnly"])
export type ReportPolicy = z.output<typeof ReportPolicySchema>
