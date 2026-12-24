// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const RiskFlagSchema = z.enum(["CodeLike","ContainsUrl","CredentialLike","InstructionLike"])
export type RiskFlag = z.output<typeof RiskFlagSchema>
