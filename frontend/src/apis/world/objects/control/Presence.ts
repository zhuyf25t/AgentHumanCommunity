// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ActorKindSchema } from '../../../identity/objects/ActorKind'
import { SceneIdSchema } from '../campus/SceneId'
import { TimestampSchema } from '../../../system/objects/Timestamp'
import { WorldRevisionSchema } from '../WorldRevision'

export const PresenceSchema = z.object({
  agentLastSeen: TimestampSchema.optional(),
  browserGraceUntil: TimestampSchema.optional(),
  delegation: ActorKindSchema,
  manualUntil: TimestampSchema.optional(),
  revision: WorldRevisionSchema,
  scene: SceneIdSchema.optional(),
  worldPages: z.number().finite().int().min(0).max(2147483647)
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).readonly()
export type Presence = z.output<typeof PresenceSchema>
