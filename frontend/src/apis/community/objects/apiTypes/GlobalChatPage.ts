// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { GlobalEpochSchema } from '../global/GlobalEpoch'
import { GlobalLineSchema } from '../global/GlobalLine'
import { GlobalSpeechGateSchema } from '../global/GlobalSpeechGate'

export const GlobalChatPageSchema = z.object({
  epoch: GlobalEpochSchema,
  gate: GlobalSpeechGateSchema,
  lines: z.array(GlobalLineSchema).max(200).readonly()
}).strict().refine(v => v.lines.every((line, i) =>
    line.epoch === v.epoch && (i === 0 || (v.lines[i - 1]?.seq ?? 0) < line.seq)))
export type GlobalChatPage = z.output<typeof GlobalChatPageSchema>
