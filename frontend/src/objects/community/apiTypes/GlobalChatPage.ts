// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { GlobalLineSchema } from '../GlobalLine'
import { GlobalSpeechGateSchema } from '../GlobalSpeechGate'

export const GlobalChatPageSchema = z.object({
  gate: GlobalSpeechGateSchema,
  lines: z.array(GlobalLineSchema).max(200).readonly()
}).strict().refine(v => new Set(v.lines.map(line => line.id)).size === v.lines.length)
export type GlobalChatPage = z.output<typeof GlobalChatPageSchema>
