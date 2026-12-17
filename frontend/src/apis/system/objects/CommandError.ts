// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { BlockerSchema } from '../../world/objects/control/Blocker'
import { ConflictReasonSchema } from './ConflictReason'
import { ForbiddenReasonSchema } from './ForbiddenReason'
import { MpSchema } from '../../world/objects/avatars/Mp'
import { TimestampSchema } from './Timestamp'

export const CommandErrorSchema = z.union([
  z.object({
    kind: z.literal("Conflict"),
    reason: ConflictReasonSchema
  }).strict(),
  z.object({
    kind: z.literal("Cooldown"),
    until: TimestampSchema
  }).strict(),
  z.object({
    kind: z.literal("Forbidden"),
    reason: ForbiddenReasonSchema
  }).strict(),
  z.object({
    field: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)),
    kind: z.literal("Invalid"),
    reason: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s))
  }).strict(),
  z.object({
    current: MpSchema,
    kind: z.literal("NotEnoughMp"),
    required: MpSchema
  }).strict(),
  z.object({
    kind: z.literal("NotFound"),
    what: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s))
  }).strict(),
  z.object({
    kind: z.literal("OutOfRange"),
    maxDistance: z.number().finite().min(0).max(1.7976931348623157e+308)
  }).strict(),
  z.object({
    blockers: z.array(BlockerSchema).min(1).max(2).readonly().refine(xs => xs.length !== 2 || xs[0] === 'AgentOffline' && xs[1] === 'HumanControl'),
    kind: z.literal("Paused")
  }).strict(),
  z.object({
    kind: z.literal("RateLimited"),
    retryAfterMs: z.number().finite().int().min(1).max(9007199254740991)
  }).strict(),
  z.object({
    kind: z.literal("Unauthenticated")
  }).strict()
])
export type CommandError = z.output<typeof CommandErrorSchema>

export const commandHttpStatus = Object.freeze({
  "Conflict": 409,
  "Cooldown": 429,
  "Forbidden": 403,
  "Invalid": 400,
  "NotEnoughMp": 422,
  "NotFound": 404,
  "OutOfRange": 422,
  "Paused": 423,
  "RateLimited": 429,
  "Unauthenticated": 401
}) satisfies Record<CommandError['kind'], number>
