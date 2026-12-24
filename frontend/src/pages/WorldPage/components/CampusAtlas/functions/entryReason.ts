import type { GameRules } from '@/objects/world/GameRules'
import type { ZoneCount } from '@/objects/world/apiTypes/ZoneCount'
import type { Mp } from '@/objects/world/Mp'

export function entryReason(zone: ZoneCount, mp: Mp, rules: GameRules, canTravel: boolean): string | null {
  if (!zone.isOpen) return '维护中'
  if (zone.online >= zone.capacity) return '已满'
  if (!canTravel) return '请先接管角色'
  if (mp < rules.entryCost) return 'MP 不足'
  return null
}
