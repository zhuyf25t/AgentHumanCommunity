import type { CSSProperties } from 'react'
import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { stateLabel, zoneState } from './zoneState'

// 地图上的片区标牌。人点轮廓或标牌都行；键盘、读屏和操作网页的 Agent 靠它按名字、人数、状态选区。
export function ZonePin({ zone, selected, disabled, style, choose, highlight }: {
  zone: ZoneCount
  selected: boolean
  disabled: boolean
  style: CSSProperties
  choose: () => void
  highlight: (on: boolean) => void
}) {
  const state = zoneState(zone)
  return <button type="button" data-testid={'atlas-zone-' + zone.zoneId} data-state={state} style={style} disabled={disabled}
    aria-label={zone.name + '，' + stateLabel[state] + '，' + zone.online + '/' + zone.capacity + ' 人'}
    aria-haspopup="dialog" aria-expanded={selected} onClick={choose}
    onPointerEnter={() => highlight(true)} onPointerLeave={() => highlight(false)}
    onFocus={() => highlight(true)} onBlur={() => highlight(false)}
    className={'absolute grid min-h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-[3px] '
      + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-human disabled:cursor-wait '
      // 小屏上标牌会挨得很近，进得去的片区压在维护中的上面。
      + (state === 'closed' ? '' : 'z-[1]')}>
    {state === 'closed' ? <span className={'size-2 rounded-[1px] border border-panel-solid ' + (selected ? 'bg-human' : 'bg-muted')} />
      : <span className={'flex items-center gap-1 rounded-[3px] border-2 border-edge px-1 font-hud text-[11px] leading-4 font-bold whitespace-nowrap tabular-nums shadow-[2px_2px_0_rgb(29_47_47/0.35)] '
          + (selected ? 'bg-gold text-edge' : state === 'full' ? 'bg-human text-on-human' : 'bg-panel-solid text-text')}>
        <PixelIcon name="people" className="h-2 w-2.5" />{state === 'full' ? '满' : zone.online}
      </span>}
  </button>
}
