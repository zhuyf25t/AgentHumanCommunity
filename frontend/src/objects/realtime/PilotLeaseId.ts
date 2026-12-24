// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const PilotLeaseIdSchema = z.string().uuid().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => s === s.toLowerCase()).refine(s => new RegExp("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", 'u').test(s)).refine(s => { const n = Array.from(s).length; return n >= 36 && n <= 36 }).brand<"PilotLeaseId">()
export type PilotLeaseId = z.output<typeof PilotLeaseIdSchema>
