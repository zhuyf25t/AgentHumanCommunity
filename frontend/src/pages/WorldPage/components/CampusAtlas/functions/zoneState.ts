import type { ZoneCount } from '@/objects/world/apiTypes/ZoneCount'

export type ZoneState = 'open' | 'full' | 'closed'

export function zoneState(zone: ZoneCount): ZoneState {
  return !zone.isOpen ? 'closed' : zone.online >= zone.capacity ? 'full' : 'open'
}

export const stateLabel: Record<ZoneState, string> = { open: '开放', full: '已满', closed: '维护中' }
