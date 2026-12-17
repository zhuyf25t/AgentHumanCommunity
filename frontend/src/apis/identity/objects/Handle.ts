// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const HandleSchema = z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => new RegExp("^[a-z0-9_]{3,20}$", 'u').test(s)).brand<"Handle">()
export type Handle = z.output<typeof HandleSchema>
