import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import { stateLabel, zoneState, type ZoneState } from './zoneState'

const stateDot: Record<ZoneState, string> = { open: 'bg-jade', full: 'bg-human', closed: 'bg-muted/50' }

// 仅在图上点不到时使用：底图加载失败，或片区在底图里没有轮廓。
export function ZoneList({ zones, selected, disabled, choose }: {
  zones: readonly ZoneCount[]
  selected: ZoneId | null
  disabled: boolean
  choose: (id: ZoneId) => void
}) {
  const ordered = [...zones].sort((a, b) => Number(zoneState(a) !== 'open') - Number(zoneState(b) !== 'open'))
  return <div role="group" aria-label="片区列表" className="grid min-h-0 content-start gap-1 overflow-y-auto p-1">
    {ordered.map(zone => {
      const state = zoneState(zone)
      return <button type="button" key={zone.zoneId} disabled={disabled} data-testid={'atlas-zone-' + zone.zoneId}
        aria-pressed={zone.zoneId === selected} onClick={() => choose(zone.zoneId)}
        className={'flex min-h-11 cursor-pointer items-center gap-2 rounded-control border-2 border-transparent px-2.5 text-left hover:border-edge/40 '
          + 'focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-wait aria-pressed:border-edge aria-pressed:bg-gold/30 '
          + (state === 'closed' ? 'text-muted' : 'bg-raise')}>
        <span aria-hidden="true" className={'size-2 rounded-[1px] ' + stateDot[state]} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{zone.name}</span>
        <span className="text-[11px] whitespace-nowrap text-muted">
          <span className="font-hud tabular-nums">{zone.online}/{zone.capacity}</span> {stateLabel[state]}
        </span>
      </button>
    })}
  </div>
}
