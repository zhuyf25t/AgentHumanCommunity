// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const ControlChoiceSchema = z.enum(["Agent","Human","Take20"])
export type ControlChoice = z.output<typeof ControlChoiceSchema>
