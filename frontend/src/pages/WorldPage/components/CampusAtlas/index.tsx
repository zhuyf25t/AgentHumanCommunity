import { useLayoutEffect, useRef, useState } from 'react'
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
import { useAtlasArt } from './atlasArt'
import { entryReason } from './entryReason'
import { ZoneList, zoneState } from './ZoneList'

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
// 手机上地图框占满剩余空间；画布 object-contain 与 SVG 默认 meet 同样居中缩放，热区始终对齐。
const paper = 'bg-[#e9e6d3]'

function AtlasPicture({ zones, selected, choose, className = '' }: {
  zones: readonly ZoneCount[]
  selected: ZoneId | null
  choose?: (id: ZoneId) => void
  className?: string
}) {
  const { data, failed, reload } = useAtlasArt()
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!data || !ctx) return
    ctx.drawImage(data.image, 0, 0, data.width, data.height)
  }, [data])

  const frame = 'relative min-h-0 overflow-hidden rounded-panel border-2 border-edge shadow-pixel ' + paper + ' ' + className
  if (!data) return <div className={frame + ' grid aspect-[10/11] place-content-center gap-2 p-4 text-center text-sm text-muted'}>
    <p role="status">{failed ? '校园底图暂时不可用' : '正在加载校园底图…'}</p>
    <PixelButton onClick={reload}>重新加载底图</PixelButton>
  </div>

  return <div className={frame} style={{ aspectRatio: data.width + ' / ' + data.height }}>
    <canvas data-testid="atlas-picture" width={data.width} height={data.height} ref={ref}
      aria-label="校园总图" className="absolute inset-0 size-full object-contain" />
    <svg aria-hidden="true" viewBox={'0 0 ' + data.width + ' ' + data.height} className="absolute inset-0 size-full">
      {data.regions.map(({ zoneId, polygon }) => {
        const zone = zones.find(value => value.zoneId === zoneId)
        if (!zone) return null
        const active = selected === zoneId
        const state = zoneState(zone)
        return <polygon key={zoneId} data-testid={'atlas-region-' + zoneId} data-state={state}
          points={polygon.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke"
          strokeDasharray={state === 'closed' && !active ? '4 4' : undefined}
          className={'cursor-pointer transition-[fill] motion-reduce:transition-none ' + (active
            ? 'fill-gold/45 stroke-human stroke-[3]'
            : state === 'open' ? 'fill-jade/10 stroke-jade stroke-2 hover:fill-gold/30'
            : 'fill-edge/15 stroke-edge/50 stroke-[1.5] hover:fill-edge/25')}
          onClick={() => choose?.(zoneId)}>
          <title>{zone.name}</title>
        </polygon>
      })}
    </svg>
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
      title="© OpenStreetMap contributors (ODbL)"
      className="absolute right-1 bottom-1 rounded-[3px] border border-edge/40 bg-panel-solid/90 px-1.5 py-0.5 text-[11px] leading-4 text-text underline underline-offset-2 hover:bg-panel-solid focus-visible:outline-2 focus-visible:outline-gold max-sm:px-1 max-sm:text-[10px]">
      © OpenStreetMap contributors<span className="max-sm:hidden"> (ODbL)</span>
    </a>
  </div>
}

function AtlasPreview({ close, guest }: Extract<CampusAtlasProps, { kind: 'preview' }>) {
  const dialog = useMapDialog()
  const content = <>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">校园预览 <span className="text-xs font-normal text-muted">· 只能查看，进入片区后才能走动</span></h2>
      <PixelButton onClick={close}>关闭预览</PixelButton>
    </header>
    <AtlasPicture zones={[]} selected={null} className="mx-auto max-h-full max-w-full" />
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

function Selection({ zone, snapshot, rules, reason, busy, error, failure, confirm }: {
  zone: ZoneCount | undefined
  snapshot: AtlasSnapshot
  rules: GameRules
  reason: string | null
  busy: boolean
  error: string | null
  failure: string | null
  confirm: () => void
}) {
  const short = snapshot.mp < rules.entryCost
  const blocked = !!zone && !busy && reason !== null && zone !== undefined && entryBlocked(reason)
  return <div data-testid="atlas-selection" className="grid shrink-0 gap-2 rounded-control border-2 border-edge bg-raise p-2.5 max-md:gap-1.5 max-md:p-2">
    <div className="flex min-w-0 items-baseline justify-between gap-2">
      <h3 className="min-w-0 truncate text-base font-bold">{zone ? zone.name : '还没选片区'}</h3>
      {zone && <span className="shrink-0 font-hud text-xs tabular-nums text-muted">{zone.online}/{zone.capacity} 人</span>}
    </div>
    <dl className="grid grid-cols-2 gap-x-3 text-xs">
      <div className="flex justify-between gap-1"><dt className="text-muted">余额</dt>
        <dd className={'font-bold tabular-nums ' + (short ? 'text-danger' : 'text-mp')}>{snapshot.mp} MP</dd></div>
      <div className="flex justify-between gap-1"><dt className="text-muted">入区费用</dt>
        <dd className="font-bold tabular-nums">{rules.entryCost} MP</dd></div>
    </dl>
    {failure && <p role="alert" className="text-xs text-danger">{failure}</p>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <p role="status" className={'text-xs ' + (blocked ? 'font-bold text-danger' : 'text-muted')}>
      {reason === null ? '确认后扣除入区费用，由服务器安排落点。' : blocked ? <>无法进入：<b>{reason}</b></> : reason}
    </p>
    <PixelButton data-testid="atlas-confirm" tone="primary" pending={busy} disabled={reason !== null}
      className="min-h-11 w-full text-sm" onClick={confirm}>
      {busy ? '正在进入…' : '确认进入' + (zone ? ' ' + zone.name : '')}
    </PixelButton>
  </div>
}

// 片区本身的限制（维护、满员、余额、控制权）用红字说明，其余是等待中的提示。
function entryBlocked(reason: string): boolean {
  return ['维护中', '已满', 'MP 不足', '请先接管角色'].includes(reason)
}

function AtlasPicker({ snapshot, rules, enter, refresh, travelState, refreshState }: SelectProps) {
  const [selected, setSelected] = useState<ZoneId | null>(null)
  const zone = snapshot.zones.find(value => value.zoneId === selected)
  const busy = !!travelState && travelBusy(travelState)
  const refreshing = refreshState?.kind === 'submitting'
  const failed = refreshState?.kind === 'failed'
  const reason = !zone ? '在地图或列表里点一个片区' : busy ? '正在进入片区…' :
    refreshing ? '正在核对片区…' : failed ? '请先刷新片区' : entryReason(zone, snapshot.mp, rules, !!enter)
  const error = travelState?.kind === 'failed' && travelState.selection.target.kind === 'enter' &&
    travelState.selection.target.zoneId === selected ? describeFailure(travelState.failure) : null
  function choose(id: ZoneId) {
    if (!busy) setSelected(id)
  }
  const open = snapshot.zones.filter(row => zoneState(row) === 'open').length

  return <section aria-label="校园总图" data-testid="campus-atlas"
    className="absolute inset-x-3 top-3 bottom-[84px] flex min-h-0 justify-center gap-3 max-md:top-[120px] max-md:bottom-[76px] max-md:flex-col max-md:gap-2 md:left-[312px]">
    <AtlasPicture zones={snapshot.zones} selected={zone?.zoneId ?? null} choose={choose}
      className="md:h-full md:max-w-[calc(100%-22rem)] max-md:min-h-40 max-md:w-full max-md:flex-1" />
    <PixelPanel className="flex min-h-0 w-[21rem] shrink-0 flex-col gap-2 bg-panel-solid! p-3 text-sm max-md:w-full max-md:p-2">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base leading-tight font-bold">选择入场片区</h2>
          <p className="text-[11px] text-muted max-md:[@media(max-height:700px)]:hidden">
            {open} 区可进入 · 共 {snapshot.zones.length} 区 · 采样 <time dateTime={snapshot.sampledAt}>
              {new Date(snapshot.sampledAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </time>
          </p>
        </div>
        <PixelButton disabled={busy} pending={refreshing} onClick={refresh} className="shrink-0">
          {refreshing ? '刷新中…' : '刷新人数'}
        </PixelButton>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-2 max-md:flex-col-reverse">
        <Selection zone={zone} snapshot={snapshot} rules={rules} reason={reason} busy={busy} error={error}
          failure={failed ? describeFailure(refreshState.failure) : null}
          confirm={() => { if (zone && !reason) enter?.(zone.zoneId) }} />
        <ZoneList zones={snapshot.zones} selected={selected} disabled={busy} choose={choose} />
      </div>
    </PixelPanel>
  </section>
}

export function CampusAtlas(props: CampusAtlasProps) {
  return props.kind === 'preview' ? <AtlasPreview key={String(!!props.guest)} {...props} /> : <AtlasPicker {...props} />
}
