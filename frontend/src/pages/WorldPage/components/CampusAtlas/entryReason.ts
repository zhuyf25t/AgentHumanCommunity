import type { GameRules } from '@/apis/world/objects/GameRules'
import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import type { Mp } from '@/apis/world/objects/avatars/Mp'

export function entryReason(zone: ZoneCount, mp: Mp, rules: GameRules, canTravel: boolean): string | null {
  if (!zone.isOpen) return '维护中'
  if (zone.online >= zone.capacity) return '已满'
  if (!canTravel) return '请先接管角色'
  if (mp < rules.entryCost) return 'MP 不足'
  return null
}
