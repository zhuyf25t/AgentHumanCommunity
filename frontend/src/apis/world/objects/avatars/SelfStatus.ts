// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AvatarViewSchema } from './AvatarView'
import { MpSchema } from './Mp'
import { RouteSchema } from '../movement/Route'
import { TimestampSchema } from '../../../system/objects/Timestamp'

export const SelfStatusSchema = z.object({
  avatar: AvatarViewSchema,
  mp: MpSchema,
  route: RouteSchema.optional(),
  socialCooldownUntil: TimestampSchema.optional()
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined)).readonly()
export type SelfStatus = z.output<typeof SelfStatusSchema>
