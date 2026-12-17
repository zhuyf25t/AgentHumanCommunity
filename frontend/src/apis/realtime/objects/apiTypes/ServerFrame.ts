// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AgentGateSchema } from '../../../world/objects/control/AgentGate'
import { AvatarViewSchema } from '../../../world/objects/avatars/AvatarView'
import { EventSchema } from '../Event'
import { PilotLeaseIdSchema } from '../PilotLeaseId'
import { SelfStatusSchema } from '../../../world/objects/avatars/SelfStatus'
import { WalkSeqSchema } from '../../../world/objects/movement/WalkSeq'
import { WorldInfoSchema } from '../../../world/objects/apiTypes/campus/WorldInfo'
import { WorldRevisionSchema } from '../../../world/objects/WorldRevision'

export const ServerFrameSchema = z.union([
  z.object({
    kind: z.literal("CampusChanged")
  }).strict(),
  z.object({
    gate: AgentGateSchema,
    kind: z.literal("GateChanged")
  }).strict(),
  z.object({
    event: EventSchema,
    kind: z.literal("Relay")
  }).strict(),
  z.union([
    z.object({
      kind: z.literal("RoleChanged"),
      lease: PilotLeaseIdSchema,
      role: z.literal("Pilot")
    }).strict(),
    z.object({
      kind: z.literal("RoleChanged"),
      role: z.literal("Occupied")
    }).strict().transform((v): typeof v & { lease?: never } => v),
    z.object({
      kind: z.literal("RoleChanged"),
      role: z.literal("Monitor")
    }).strict().transform((v): typeof v & { lease?: never } => v)
  ]),
  z.object({
    avatars: z.array(AvatarViewSchema).readonly(),
    kind: z.literal("Roster"),
    revision: WorldRevisionSchema
  }).strict().refine(v =>
    new Set(v.avatars.map(a => a.accountId)).size === v.avatars.length &&
    v.avatars.every(a => a.scene === v.avatars[0]?.scene)),
  z.object({
    kind: z.literal("Status"),
    resolvedThrough: WalkSeqSchema.optional(),
    revision: WorldRevisionSchema,
    self: SelfStatusSchema
  }).strict().refine((v): v is {
    [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
  } => Object.values(v).every(value => value !== undefined)),
  z.union([
    z.object({
      gate: AgentGateSchema,
      info: WorldInfoSchema,
      kind: z.literal("Welcome"),
      lease: PilotLeaseIdSchema,
      role: z.literal("Pilot")
    }).strict(),
    z.object({
      gate: AgentGateSchema,
      info: WorldInfoSchema,
      kind: z.literal("Welcome"),
      role: z.literal("Occupied")
    }).strict().transform((v): typeof v & { lease?: never } => v),
    z.object({
      gate: AgentGateSchema,
      info: WorldInfoSchema,
      kind: z.literal("Welcome"),
      role: z.literal("Monitor")
    }).strict().transform((v): typeof v & { lease?: never } => v)
  ])
])
export type ServerFrame = z.output<typeof ServerFrameSchema>
