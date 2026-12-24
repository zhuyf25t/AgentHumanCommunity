// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AvatarRevisionSchema } from '../AvatarRevision'
import { ControlChoiceSchema } from './ControlChoice'

export const DelegationRequestSchema = z.object({
  choice: ControlChoiceSchema,
  expected: AvatarRevisionSchema
}).strict()
export type DelegationRequest = z.output<typeof DelegationRequestSchema>
