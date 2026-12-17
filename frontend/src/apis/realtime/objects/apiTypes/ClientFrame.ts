// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { WalkInputSchema } from '../../../world/objects/movement/WalkInput'
import { WalkSeqSchema } from '../../../world/objects/movement/WalkSeq'
import { WorldRevisionSchema } from '../../../world/objects/WorldRevision'

export const ClientFrameSchema = z.union([
  z.object({
    kind: z.literal("StopWalk"),
    revision: WorldRevisionSchema,
    seq: WalkSeqSchema
  }).strict(),
  z.object({
    input: WalkInputSchema,
    kind: z.literal("Walk"),
    revision: WorldRevisionSchema
  }).strict(),
  z.object({
    kind: z.literal("TakeOver")
  }).strict()
])
export type ClientFrame = z.output<typeof ClientFrameSchema>
