// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ControlChoiceSchema } from './ControlChoice'
import { WorldRevisionSchema } from '../../WorldRevision'

export const DelegationRequestSchema = z.object({
  choice: ControlChoiceSchema,
  expected: WorldRevisionSchema
}).strict()
export type DelegationRequest = z.output<typeof DelegationRequestSchema>
