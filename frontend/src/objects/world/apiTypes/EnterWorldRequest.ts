// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AvatarRevisionSchema } from '../AvatarRevision'
import { ZoneIdSchema } from '../ZoneId'

export const EnterWorldRequestSchema = z.object({
  expected: AvatarRevisionSchema,
  zoneId: ZoneIdSchema
}).strict()
export type EnterWorldRequest = z.output<typeof EnterWorldRequestSchema>
