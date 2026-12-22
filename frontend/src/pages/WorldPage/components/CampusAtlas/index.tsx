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
import { useMapDialog } from '../../hooks/useMapDialog'
import type { TravelState } from '../../objects/TravelState'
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

type CampusAtlasProps = { kind: 'preview'; close: () => void; guest?: boolean } | SelectProps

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
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
      title="© OpenStreetMap contributors (ODbL)"
      className="absolute right-1 bottom-1 rounded-[3px] border border-edge/40 bg-panel-solid/90 px-1 py-0.5 text-[10px] leading-4 text-text underline underline-offset-2 hover:bg-panel-solid focus-visible:outline-2 focus-visible:outline-gold">
      © OpenStreetMap contributors
    </a>
  </div>
}

function AtlasPreview({ close, guest }: Extract<CampusAtlasProps, { kind: 'preview' }>) {
  const dialog = useMapDialog()
  const { data, failed, reload } = useAtlasArt()
  const content = <>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">校园预览 <span className="text-xs font-normal text-muted">· 只能查看，进入片区后才能走动</span></h2>
      <PixelButton onClick={close}>关闭预览</PixelButton>
    </header>
    {data ? <AtlasPicture data={data} className="mx-auto min-h-0 max-h-full max-w-full" />
      : <div className={frame + 'grid place-content-center gap-2 p-4 text-center text-sm text-muted'}>
        <p role="status">{failed ? '校园底图暂时不可用' : '正在加载校园底图…'}</p>
        <PixelButton onClick={reload}>重新加载底图</PixelButton>
      </div>}
  </>
  if (guest) return <section aria-label="校园预览"
    className="absolute inset-x-3 top-24 bottom-6 mx-auto grid max-w-[54rem] grid-rows-[auto_minmax(0,1fr)] gap-3 text-text">
    {content}
  </section>
  return <dialog ref={dialog} aria-label="校园预览" onCancel={e => { e.preventDefault(); close() }}
    className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[min(54rem,100%-2rem)] max-w-none grid-rows-[auto_minmax(0,1fr)] gap-3 rounded-panel border-2 border-edge bg-panel-solid p-3 text-text shadow-[5px_5px_0_rgb(0_0_0/0.25)] open:grid backdrop:bg-[rgb(20_32_32/0.6)]">
    {content}
  </dialog>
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
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') dismiss.current() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [selected])

  const box = data ? mapBox(size, data) : null
  const spot = zone && spots.get(zone.zoneId)
  const others = snapshot.zones.flatMap(row => {
    const other = row.isOpen && row.zoneId !== selected ? spots.get(row.zoneId) : undefined
    return other ? [other] : []
  })
  const place = box && spot ? cardPlace(size, box, spot, others) : { kind: 'bottom' as const }
  const unplaced = data ? snapshot.zones.filter(row => !spots.has(row.zoneId)) : []
  const card = (className: string, style?: CSSProperties) => zone && <EntryCard key={zone.zoneId} zone={zone} snapshot={snapshot} rules={rules}
    reason={reason} busy={busy} error={error} close={close} className={className} style={style}
    confirm={() => { if (!reason) enter?.(zone.zoneId) }} />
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
          <div className="absolute top-1.5 right-1.5">{refreshButton}</div>
          {failure ? <p role="alert" className="absolute inset-x-1.5 bottom-8 rounded-[3px] border-2 border-danger bg-panel-solid px-2 py-1 text-xs text-danger">{failure}</p>
            : !zone && <p className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-[3px] border-2 border-edge bg-gold px-2 py-0.5 text-xs font-bold text-edge">
              点地图上的片区进入
            </p>}
        </AtlasPicture>
      </div>
      {unplaced.length > 0 && <PixelPanel className="absolute right-0 bottom-0 z-10 flex max-h-40 w-56 flex-col bg-panel-solid!">
        <ZoneList zones={unplaced} selected={selected} disabled={busy} choose={choose} />
      </PixelPanel>}
      {place.kind === 'beside' && <span aria-hidden="true" className="absolute z-20 h-4 w-2.5 -translate-y-1/2 bg-edge"
        style={{ top: place.top + place.tail, ...(place.side === 'right'
          ? { left: place.left - 9, clipPath: 'polygon(100% 0,100% 100%,0 50%)' }
          : { left: place.left + CARD_WIDTH - 1, clipPath: 'polygon(0 0,100% 50%,0 100%)' }) }} />}
      {place.kind === 'beside' ? card('absolute z-20', { width: CARD_WIDTH, left: place.left, top: place.top })
        : card('absolute inset-x-0 bottom-0 z-20')}
    </>}
  </section>
}

export function CampusAtlas(props: CampusAtlasProps) {
  return props.kind === 'preview' ? <AtlasPreview key={String(!!props.guest)} {...props} /> : <AtlasPicker {...props} />
}
