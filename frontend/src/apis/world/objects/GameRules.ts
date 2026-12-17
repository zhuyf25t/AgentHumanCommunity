// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { HpSchema } from './avatars/Hp'
import { MpSchema } from './avatars/Mp'

export const GameRulesSchema = z.object({
  acquaintCost: MpSchema,
  agentTimeoutSec: z.number().finite().int().min(1).max(2147483647),
  circleCreateCost: MpSchema,
  circleRadius: z.number().finite().min(0),
  connectionTimeoutSec: z.number().finite().int().min(1).max(2147483647),
  entryCost: MpSchema,
  formingSec: z.number().finite().int().min(1).max(2147483647),
  hpMax: HpSchema,
  hpRegenPerMin: HpSchema,
  interactRadius: z.number().finite().min(0),
  inviteTtlSec: z.number().finite().int().min(1).max(2147483647),
  knockoutCooldownSec: z.number().finite().int().min(0).max(2147483647),
  messageCost: MpSchema,
  missedKeepDays: z.number().finite().int().min(1).max(2147483647),
  moveMaxSteps: z.number().finite().int().min(1).max(2147483647),
  mpMax: MpSchema,
  mpPerTileWalked: MpSchema,
  mpRegenPerSec: z.number().finite().min(0),
  observeMaxWaitSec: z.number().finite().int().min(1).max(2147483647),
  pendingRequestCap: z.number().finite().int().min(1).max(2147483647),
  presenceGraceSec: z.number().finite().int().min(0).max(2147483647),
  promoteMinMessagesEach: z.number().finite().int().min(1).max(2147483647),
  repelCost: MpSchema,
  repelDamage: HpSchema,
  repelRadius: z.number().finite().min(0),
  scatterGraceSec: z.number().finite().int().min(1).max(2147483647),
  settleQuorum: z.number().finite().int().min(1).max(2147483647),
  settledIdleExpireHours: z.number().finite().int().min(1).max(2147483647),
  teleportBaseCost: MpSchema,
  teleportCostPerTile: MpSchema,
  teleportMaxCost: MpSchema,
  tempFriendTtlHours: z.number().finite().int().min(1).max(2147483647),
  visionRadius: z.number().finite().int().min(0).max(2147483647),
  walkSpeedTilesPerSec: z.number().finite().gt(0),
  wsPingSec: z.number().finite().int().min(1).max(2147483647)
}).strict().refine(v =>
    v.hpMax > 0 && v.mpMax > 0 && v.entryCost > 0 && v.entryCost <= v.mpMax &&
    v.teleportMaxCost >= v.teleportBaseCost && v.connectionTimeoutSec > v.wsPingSec &&
    v.agentTimeoutSec > v.observeMaxWaitSec)
export type GameRules = z.output<typeof GameRulesSchema>
