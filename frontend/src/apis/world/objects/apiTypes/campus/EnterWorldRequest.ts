// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { WorldRevisionSchema } from '../../WorldRevision'
import { ZoneIdSchema } from '../../campus/ZoneId'

export const EnterWorldRequestSchema = z.object({
  expected: WorldRevisionSchema,
  zoneId: ZoneIdSchema
}).strict()
export type EnterWorldRequest = z.output<typeof EnterWorldRequestSchema>
