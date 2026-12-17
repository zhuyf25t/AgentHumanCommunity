// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { FacingSchema } from './Facing'
import { WalkSeqSchema } from './WalkSeq'

export const WalkInputSchema = z.object({
  direction: FacingSchema,
  seq: WalkSeqSchema
}).strict()
export type WalkInput = z.output<typeof WalkInputSchema>
