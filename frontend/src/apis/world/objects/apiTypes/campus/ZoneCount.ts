// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ZoneIdSchema } from '../../campus/ZoneId'

export const ZoneCountSchema = z.object({
  capacity: z.number().finite().int().min(1).max(2147483647),
  isOpen: z.boolean(),
  name: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => /[^\x00-\x20]/.test(s)),
  online: z.number().finite().int().min(0).max(2147483647),
  zoneId: ZoneIdSchema
}).strict().refine(v => v.online <= v.capacity)
export type ZoneCount = z.output<typeof ZoneCountSchema>
