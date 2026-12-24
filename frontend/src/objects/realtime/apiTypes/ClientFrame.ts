// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AvatarRevisionSchema } from '../../world/AvatarRevision'
import { WalkInputSchema } from '../../world/WalkInput'
import { WalkSeqSchema } from '../../world/WalkSeq'

export const ClientFrameSchema = z.union([
  z.object({
    kind: z.literal("StopWalk"),
    revision: AvatarRevisionSchema,
    seq: WalkSeqSchema
  }).strict(),
  z.object({
    input: WalkInputSchema,
    kind: z.literal("Walk"),
    revision: AvatarRevisionSchema
  }).strict(),
  z.object({
    kind: z.literal("TakeOver")
  }).strict()
])
export type ClientFrame = z.output<typeof ClientFrameSchema>
