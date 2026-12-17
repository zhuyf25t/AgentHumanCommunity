// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const TimestampSchema = z.string().datetime({ precision: 3 }).refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).brand<"Timestamp">()
export type Timestamp = z.output<typeof TimestampSchema>
