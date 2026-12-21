import { useLayoutEffect, useRef } from 'react'
import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'

export type ZoneState = 'open' | 'full' | 'closed'

export function zoneState(zone: ZoneCount): ZoneState {
  return !zone.isOpen ? 'closed' : zone.online >= zone.capacity ? 'full' : 'open'
}

const stateLabel: Record<ZoneState, string> = { open: '开放', full: '已满', closed: '维护中' }
const stateDot: Record<ZoneState, string> = { open: 'bg-jade', full: 'bg-human', closed: 'bg-muted/50' }

// 开放片区排在前面；选中项随地图点击滚入可见区域，列表滚动不会改变选择。
export function ZoneList({ zones, selected, disabled, choose }: {
  zones: readonly ZoneCount[]
  selected: ZoneId | null
  disabled: boolean
  choose: (id: ZoneId) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = list.current
    const row = selected ? box?.querySelector<HTMLElement>('[data-zone="' + selected + '"]') : null
    if (!box || !row) return
    // 只滚动列表自身（手机上是横向条），不带动页面或地图。
    const outer = box.getBoundingClientRect()
    const inner = row.getBoundingClientRect()
    if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top
    else if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom
    if (inner.left < outer.left) box.scrollLeft -= outer.left - inner.left
    else if (inner.right > outer.right) box.scrollLeft += inner.right - outer.right
  }, [selected])
  const ordered = [...zones].sort((a, b) => Number(zoneState(a) !== 'open') - Number(zoneState(b) !== 'open'))
  return <div ref={list} role="group" aria-label="片区列表"
    className="-mx-1 grid min-h-0 flex-1 content-start gap-1 overflow-y-auto px-1 pb-1 max-md:flex max-md:flex-none max-md:gap-1.5 max-md:overflow-x-auto max-md:overflow-y-hidden max-md:pb-1.5 max-md:[scrollbar-width:thin]">
    {ordered.map(row => {
      const state = zoneState(row)
      const fill = Math.min(100, Math.round(100 * row.online / row.capacity))
      return <button type="button" key={row.zoneId} data-zone={row.zoneId} disabled={disabled}
        aria-pressed={row.zoneId === selected} data-testid={'atlas-zone-' + row.zoneId}
        onClick={() => choose(row.zoneId)}
        className={'grid min-h-11 shrink-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded-control border-2 px-2.5 py-1.5 text-left '
          + 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold disabled:cursor-wait max-md:min-w-[8.5rem] '
          + (state === 'closed' ? 'border-transparent text-muted hover:border-line hover:bg-raise ' : 'border-transparent bg-raise hover:border-edge/40 ')
          + 'aria-pressed:border-edge! aria-pressed:bg-gold/30! aria-pressed:text-text! aria-pressed:shadow-key'}>
        <span aria-hidden="true" className={'size-2 rounded-[1px] ' + stateDot[state]} />
        <span className="truncate text-[13px] font-bold">{row.name}</span>
        <span className="text-right text-[11px] whitespace-nowrap text-muted">
          <span className="font-hud tabular-nums">{row.online}/{row.capacity}</span>
          <span className={'ml-1.5 ' + (state === 'open' ? 'text-jade' : state === 'full' ? 'font-bold text-human' : '')}>{stateLabel[state]}</span>
        </span>
        <span aria-hidden="true" className="col-span-2 col-start-2 mt-1 h-1 overflow-hidden rounded-[1px] bg-edge/10">
          <span className={'block h-full ' + (state === 'full' ? 'bg-human' : 'bg-jade')} style={{ width: fill + '%' }} />
        </span>
      </button>
    })}
  </div>
}
