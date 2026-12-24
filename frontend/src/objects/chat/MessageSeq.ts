// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const MessageSeqSchema = z.number().finite().int().min(0).max(9007199254740991).brand<"MessageSeq">()
export type MessageSeq = z.output<typeof MessageSeqSchema>
