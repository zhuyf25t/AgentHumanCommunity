import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { AtlasSnapshot } from '@/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'
import type { CommandState } from '@/platform/async/CommandState'
import { describeFailure } from '@/platform/http/describeFailure'
import { travelBusy } from '../../hooks/travel/useTravel'
import type { TravelState } from '../../objects/TravelState'
import { AtlasCredit } from './AtlasCredit'
import { AtlasPreview, GuestCampus } from './AtlasPreview'
import { AtlasToday } from './AtlasToday'
import { EntryCard } from './EntryCard'
import { ZoneList } from './ZoneList'
import { ZonePin } from './ZonePin'
import { useAtlasArt, type AtlasArt } from './atlasArt'
import { CARD_WIDTH, cardPlace, mapBox, WIDE, zoneSpot } from './atlasLayout'
import { entryReason } from './entryReason'
import { useElementSize } from './useElementSize'
import { zoneState } from './zoneState'

type SelectProps = {
  kind: 'select'
  snapshot: AtlasSnapshot
  rules: GameRules
  refresh: () => void
  enter: ((id: ZoneId) => void) | null
  refreshState?: CommandState<void>
  travelState?: TravelState
}

type CampusAtlasProps = { kind: 'preview'; close: () => void; here?: ZoneId | null } | { kind: 'guest' } | SelectProps

// 总图纸色：与底图四周淡化的街区同色，留白处看起来仍是同一张图。
const paper = 'bg-[#e9e6d3]'
const frame = 'relative overflow-hidden rounded-panel border-2 border-edge shadow-pixel ' + paper + ' '

function AtlasPicture({ data, className = '', style, children }: {
  data: AtlasArt
  className?: string
  style?: CSSProperties
  children?: ReactNode
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    ref.current?.getContext('2d')?.drawImage(data.image, 0, 0, data.width, data.height)
  }, [data])
  return <div className={frame + className} style={{ aspectRatio: data.width + ' / ' + data.height, ...style }}>
    <canvas data-testid="atlas-picture" width={data.width} height={data.height} ref={ref}
      aria-label="校园总图" className="absolute inset-0 size-full object-contain" />
    {children}
    <AtlasCredit />
  </div>
}

function Regions({ data, zones, selected, hover, choose, setHover }: {
  data: AtlasArt
  zones: readonly ZoneCount[]
  selected: ZoneId | null
  hover: ZoneId | null
  choose: (id: ZoneId | null) => void
  setHover: (id: ZoneId | null) => void
}) {
  // 选中的轮廓最后画，描边不会被相邻片区压住。
  const ordered = [...data.regions].sort((a, b) => Number(a.zoneId === selected) - Number(b.zoneId === selected))
  return <svg aria-hidden="true" viewBox={'0 0 ' + data.width + ' ' + data.height} className="absolute inset-0 size-full"
    onClick={event => { if (event.target === event.currentTarget) choose(null) }}>
    {ordered.map(({ zoneId, polygon }) => {
      const zone = zones.find(value => value.zoneId === zoneId)
      if (!zone) return null
      const state = zoneState(zone)
      return <polygon key={zoneId} data-testid={'atlas-region-' + zoneId} data-state={state}
        points={polygon.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke"
        className={'cursor-pointer transition-[fill] motion-reduce:transition-none ' + (selected === zoneId
          ? 'fill-gold/25 stroke-human stroke-[3]'
          : state === 'closed' ? (hover === zoneId ? 'fill-[#e9e6d3]/35 stroke-edge/60 stroke-[1.5]' : 'fill-[#e9e6d3]/60 stroke-edge/25 stroke-1')
          : hover === zoneId ? 'fill-gold/20 stroke-edge stroke-[3]' : 'fill-transparent stroke-edge stroke-2')}
        onPointerEnter={() => setHover(zoneId)} onPointerLeave={() => setHover(null)}
        onClick={() => choose(zoneId)}>
        <title>{zone.name}</title>
      </polygon>
    })}
  </svg>
}

function AtlasPicker({ snapshot, rules, enter, refresh, travelState, refreshState }: SelectProps) {
  const { data, failed: missing, reload } = useAtlasArt()
  const { ref: area, size } = useElementSize<HTMLElement>()
  const [selected, setSelected] = useState<ZoneId | null>(null)
  const [hover, setHover] = useState<ZoneId | null>(null)
  const zone = snapshot.zones.find(value => value.zoneId === selected)
  const busy = !!travelState && travelBusy(travelState)
  const refreshing = refreshState?.kind === 'submitting'
  const failure = refreshState?.kind === 'failed' ? describeFailure(refreshState.failure) : null
  const reason = !zone ? null : busy ? '正在进入片区…' : refreshing ? '正在核对片区…' :
    failure ? '请先刷新人数' : entryReason(zone, snapshot.mp, rules, !!enter)
  const error = travelState?.kind === 'failed' && travelState.selection.target.kind === 'enter' &&
    travelState.selection.target.zoneId === selected ? describeFailure(travelState.failure) : null
  const spots = useMemo(() => new Map(data?.regions.map(({ zoneId, polygon }) => [zoneId, zoneSpot(polygon, data)] as const)), [data])

  function choose(id: ZoneId | null) {
    if (!busy) setSelected(id)
  }
  function close() {
    const pin = area.current?.querySelector<HTMLElement>('[data-testid="atlas-zone-' + selected + '"]')
    choose(null)
    pin?.focus({ preventScroll: true })
  }
  const dismiss = useRef(close)
  useLayoutEffect(() => { dismiss.current = close })
  useEffect(() => {
    if (!selected) return
    // 开着对话框时，Esc 先收对话框。
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) dismiss.current()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [selected])

  // MP 每秒都在恢复，采样却要等下一轮。差多少就等多久，够用时自己刷新一次。
  const wait = snapshot.zones.length && rules.mpRegenPerSec > 0 && snapshot.mp < rules.entryCost
    ? Math.ceil((rules.entryCost - snapshot.mp) / rules.mpRegenPerSec) : 0
  const reread = useRef(refresh)
  useLayoutEffect(() => { reread.current = refresh })
  useEffect(() => {
    if (!wait) return
    const timer = window.setTimeout(() => reread.current(), wait * 1000 + 300)
    return () => window.clearTimeout(timer)
  }, [wait, snapshot])

  const box = data ? mapBox(size, data) : null
  const spot = zone && spots.get(zone.zoneId)
  const others = snapshot.zones.flatMap(row => {
    const other = row.isOpen && row.zoneId !== selected ? spots.get(row.zoneId) : undefined
    return other ? [other] : []
  })
  const place = box && spot ? cardPlace(size, box, spot, others) : { kind: 'bottom' as const }
  const unplaced = data ? snapshot.zones.filter(row => !spots.has(row.zoneId)) : []
  const card = (className: string, style?: CSSProperties) => zone && <EntryCard key={zone.zoneId} zone={zone} snapshot={snapshot} rules={rules}
    reason={reason} wait={wait} busy={busy} error={error} close={close} compact={place.kind === 'under'} className={className} style={style}
    confirm={() => { if (!reason) enter?.(zone.zoneId) }} />
  const crowd = snapshot.zones.reduce((sum, row) => sum + row.online, 0)
  const open = snapshot.zones.filter(row => row.isOpen).length
  const mood = crowd ? <>此刻园子里有 <b className="font-hud text-[19px] text-human tabular-nums">{crowd}</b> 个人。</> : <>园子里现在很安静。</>
  const beside = box ? size.width - box.left - box.width - 38 : 0
  const beneath = box ? size.height - box.top - box.height : 0
  const sampled = new Date(snapshot.sampledAt).toLocaleTimeString('zh-CN', { hour12: false })
  const refreshButton = <PixelButton disabled={busy} pending={refreshing} onClick={refresh} title={'人数采样于 ' + sampled}
    className="min-h-9 px-2! text-xs!">{refreshing ? '刷新中…' : '刷新人数'}</PixelButton>

  return <section ref={area} aria-label="校园总图" data-testid="campus-atlas"
    className="absolute inset-x-3 top-3 bottom-[84px] @max-[560px]:top-[174px]">
    {!data && <PixelPanel className={'mx-auto flex max-h-full max-w-md flex-col gap-2 bg-panel-solid! p-3 text-sm ' + (size.width >= WIDE ? 'translate-x-[120px]' : '')}>
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-muted">{missing ? '校园底图暂时不可用' : '正在加载校园底图…'}</p>
        {missing && <span className="flex gap-1.5"><PixelButton onClick={reload}>重新加载底图</PixelButton>{refreshButton}</span>}
      </div>
      {missing && failure && <p role="alert" className="text-xs text-danger">{failure}</p>}
      {missing && <ZoneList zones={snapshot.zones} selected={selected} disabled={busy} choose={choose} />}
      {missing && card('shrink-0')}
    </PixelPanel>}
    {data && box && <>
      <div className="absolute" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
        <AtlasPicture data={data} className="size-full">
          <Regions data={data} zones={snapshot.zones} selected={selected} hover={hover} choose={choose} setHover={setHover} />
          {snapshot.zones.map(row => {
            const pin = spots.get(row.zoneId)?.pin
            return pin && <ZonePin key={row.zoneId} zone={row} selected={row.zoneId === selected} disabled={busy}
              style={{ left: pin.x * 100 + '%', top: pin.y * 100 + '%' }}
              choose={() => choose(row.zoneId)} highlight={on => setHover(on ? row.zoneId : null)} />
          })}
          <div className="absolute top-1.5 right-1.5 z-[2]">{refreshButton}</div>
          {failure ? <p role="alert" className="absolute inset-x-1.5 bottom-8 z-[2] rounded-[3px] border-2 border-danger bg-panel-solid px-2 py-1 text-xs text-danger">{failure}</p>
            : !zone && <p className={'pointer-events-none absolute left-1.5 z-[2] rounded-[3px] border-2 border-edge bg-gold px-2 py-0.5 text-xs font-bold text-edge ' + (box.width < 310 ? 'bottom-8' : 'bottom-1.5')}>
              点地图上的片区进入
            </p>}
        </AtlasPicture>
      </div>
      {!zone && beside >= 192 && <aside className="absolute grid justify-items-start gap-5" style={{ left: box.left + box.width + 34, top: box.top + 8, maxWidth: Math.min(280, beside) }}>
        <p className="border-r-2 border-human/70 pr-3 font-prose text-[52px] leading-none tracking-[0.18em] text-edge [writing-mode:vertical-rl]">清华园</p>
        <p className="text-sm leading-7 whitespace-nowrap text-muted">
          {mood}
          <br />亮着的 {open} 片都能走进去，<br />点哪儿就去哪儿。
        </p>
        {size.height >= 520 && <AtlasToday zones={snapshot.zones} disabled={busy} choose={choose} />}
      </aside>}
      {/* 地图右边放不下时，左下角通常还空着；左上来了通知，就先让通知说话。 */}
      {!zone && beside < 192 && size.width >= WIDE && size.height >= 440 && <aside className="absolute bottom-0 left-0 grid gap-2 group-has-[[data-notices]>*]/world:hidden" style={{ width: Math.min(280, box.left - 20) }}>
        <p className="text-sm leading-7 text-muted">{mood}</p>
        <AtlasToday zones={snapshot.zones} disabled={busy} choose={choose} />
      </aside>}
      {/* 手机上地图下面还空着，题名和人气就放在这里；选了片区或来了通知，就让位。 */}
      {!zone && !unplaced.length && size.width < WIDE && beneath >= 120 && <aside className="absolute inset-x-1 flex items-start gap-4 group-has-[[data-notices]>*]/world:hidden"
        style={{ top: box.top + box.height + 22 }}>
        <p className="border-r-2 border-human/70 pr-3 font-prose text-[30px] leading-none tracking-[0.12em] text-edge [writing-mode:vertical-rl]">清华园</p>
        {beneath >= 165 ? <div className="grid min-w-0 flex-1 gap-1 text-sm leading-7 text-muted">
          <p>{mood}</p>
          <AtlasToday compact zones={snapshot.zones} disabled={busy} choose={choose} />
        </div> : <p className="text-sm leading-7 text-muted">{mood}<br />亮着的 {open} 片都能走进去，<br />点哪儿就去哪儿。</p>}
      </aside>}
      {unplaced.length > 0 && <PixelPanel className="absolute right-0 bottom-0 z-10 flex max-h-40 w-56 flex-col bg-panel-solid!">
        <ZoneList zones={unplaced} selected={selected} disabled={busy} choose={choose} />
      </PixelPanel>}
      {place.kind === 'beside' && <span aria-hidden="true" className="absolute z-20 h-4 w-2.5 -translate-y-1/2 bg-edge"
        style={{ top: place.top + place.tail, ...(place.side === 'right'
          ? { left: place.left - 9, clipPath: 'polygon(100% 0,100% 100%,0 50%)' }
          : { left: place.left + CARD_WIDTH - 1, clipPath: 'polygon(0 0,100% 50%,0 100%)' }) }} />}
      {place.kind === 'beside' ? card('absolute z-20', { width: CARD_WIDTH, left: place.left, top: place.top })
        : place.kind === 'under' ? card('absolute left-0 z-20', { width: place.width,
          top: place.lowest === null ? 'calc(var(--card-foot,150px) - 5px)' : `min(var(--card-foot,150px) - 5px, ${place.lowest}px)` })
        : card('absolute inset-x-0 bottom-0 z-20')}
    </>}
  </section>
}

export function CampusAtlas(props: CampusAtlasProps) {
  return props.kind === 'guest' ? <GuestCampus /> : props.kind === 'preview'
    ? <AtlasPreview close={props.close} here={props.here ?? null} /> : <AtlasPicker {...props} />
}
