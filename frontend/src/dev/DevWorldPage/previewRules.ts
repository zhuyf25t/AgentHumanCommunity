import { GameRulesSchema } from '@/apis/world/objects/GameRules'

// Local display and timing parameters. The preview never debits a balance.
export const previewRules = GameRulesSchema.parse({
  entryCost: 5, mpMax: 100, mpRegenPerSec: 4, mpPerTileWalked: 0.5,
  teleportBaseCost: 10, teleportCostPerTile: 0.6, teleportMaxCost: 60,
  circleCreateCost: 20, acquaintCost: 5, messageCost: 1, repelCost: 10,
  hpMax: 100, hpRegenPerMin: 5, repelDamage: 25, knockoutCooldownSec: 300,
  visionRadius: 10, interactRadius: 4, repelRadius: 3, circleRadius: 4, walkSpeedTilesPerSec: 4,
  moveMaxSteps: 40, inviteTtlSec: 600, formingSec: 90, settleQuorum: 3, scatterGraceSec: 30,
  settledIdleExpireHours: 72, tempFriendTtlHours: 24, missedKeepDays: 7, pendingRequestCap: 20,
  promoteMinMessagesEach: 3, wsPingSec: 20, connectionTimeoutSec: 45, presenceGraceSec: 90,
  agentTimeoutSec: 60, observeMaxWaitSec: 25
})
