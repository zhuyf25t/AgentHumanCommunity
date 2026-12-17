// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { PairingCodeSchema } from '../pairing/PairingCode'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const PairingCodeIssuedSchema = z.object({
  code: PairingCodeSchema,
  expiresAt: TimestampSchema
}).strict()
export type PairingCodeIssued = z.output<typeof PairingCodeIssuedSchema>
