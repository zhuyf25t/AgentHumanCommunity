// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const WalkSeqSchema = z.number().finite().int().min(1).max(9007199254740991).brand<"WalkSeq">()
export type WalkSeq = z.output<typeof WalkSeqSchema>
