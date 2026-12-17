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

function AtlasPicture({ zones, selected, choose }: {
  zones: readonly ZoneCount[]
  selected: ZoneId | null
  choose?: (id: ZoneId) => void
}) {
  const { data, failed, reload } = useAtlasArt()
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!data || !ctx) return
    ctx.drawImage(data.image, 0, 0, data.width, data.height)
  }, [data])

  if (!data) return <div className="grid min-h-0 place-content-center gap-2 text-center text-sm text-muted">
    <p role="status">{failed ? '校园底图暂时不可用' : '正在加载校园底图…'}</p>
    <PixelButton onClick={reload}>重新加载底图</PixelButton>
  </div>

  return <div className="relative min-h-0 overflow-hidden rounded-xl border border-line bg-ground">
    <canvas data-testid="atlas-picture" width={data.width} height={data.height} ref={ref}
      aria-label="校园总图" className="absolute inset-0 size-full object-contain" />
    <svg aria-hidden="true" viewBox={'0 0 ' + data.width + ' ' + data.height} className="absolute inset-0 size-full">
      {data.regions.map(({ zoneId, polygon }) => {
        const zone = zones.find(value => value.zoneId === zoneId)
        if (!zone) return null
        const active = selected === zoneId
        return <polygon key={zoneId} data-testid={'atlas-region-' + zoneId}
          points={polygon.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke"
          className={'cursor-pointer stroke-2 transition-colors ' + (active
            ? 'fill-human/40 stroke-human' : 'fill-mp-new/15 stroke-mp-new hover:fill-mp-new/35')}
          onClick={() => choose?.(zoneId)}>
          <title>{zone.name}</title>
        </polygon>
      })}
    </svg>
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
      className="absolute right-1 bottom-1 rounded bg-black/65 px-1 text-[10px] text-white underline">
      © OpenStreetMap contributors (ODbL)
    </a>
  </div>
}

function AtlasPreview({ close, guest }: Extract<CampusAtlasProps, { kind: 'preview' }>) {
  const dialog = useMapDialog()
  const content = <>
    <header className="flex items-center justify-between">
      <h2 className="font-bold">校园预览</h2>
      <PixelButton onClick={close}>关闭预览</PixelButton>
    </header>
    <AtlasPicture zones={[]} selected={null} />
  </>
  if (guest) return <section aria-label="校园预览"
    className="absolute inset-x-3 top-24 bottom-20 mx-auto grid max-w-[54rem] grid-rows-[auto_1fr] gap-3 text-text">
    {content}
  </section>
  return <dialog ref={dialog} aria-label="校园预览" onCancel={e => { e.preventDefault(); close() }}
    className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[min(54rem,100%-2rem)] max-w-none grid-rows-[auto_1fr] gap-3 rounded-xl border border-line bg-panel-solid p-3 text-text open:grid backdrop:bg-black/70">
    {content}
  </dialog>
}

function AtlasPicker({ snapshot, rules, enter, refresh, travelState, refreshState }: SelectProps) {
  const [selected, setSelected] = useState<ZoneId | null>(null)
  const zone = snapshot.zones.find(value => value.zoneId === selected)
  const busy = !!travelState && travelBusy(travelState)
  const refreshing = refreshState?.kind === 'submitting'
  const failed = refreshState?.kind === 'failed'
  const reason = !zone ? '请选择片区' : busy ? '正在进入片区…' :
    refreshing ? '正在核对片区…' : failed ? '请先刷新片区' : entryReason(zone, snapshot.mp, rules, !!enter)
  const error = travelState?.kind === 'failed' && travelState.selection.target.kind === 'enter' &&
    travelState.selection.target.zoneId === selected ? describeFailure(travelState.failure) : null
  function choose(id: ZoneId) {
    if (!busy) setSelected(id)
  }

  return <section aria-label="校园总图" data-testid="campus-atlas"
    className="absolute inset-x-3 top-36 bottom-20 grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-3 max-[360px]:top-60 max-[360px]:overflow-auto max-[360px]:grid-rows-[minmax(9rem,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(15rem,19rem)] sm:grid-rows-1">
    <AtlasPicture zones={snapshot.zones} selected={zone?.zoneId ?? null} choose={choose} />
    <PixelPanel className="flex max-h-[45dvh] flex-col gap-2 overflow-auto bg-panel-solid! p-3 text-sm sm:max-h-none sm:gap-3 sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold">校园总图</h2>
        <PixelButton disabled={busy} pending={refreshing} onClick={refresh}>刷新人数</PixelButton>
      </header>
      <p className="text-xs text-muted">采样时间 <time dateTime={snapshot.sampledAt}>
        {new Date(snapshot.sampledAt).toLocaleTimeString('zh-CN', { hour12: false })}
      </time></p>
      <div className="grid gap-1.5" aria-label="片区列表">
        {snapshot.zones.map(row => <button type="button" key={row.zoneId} disabled={busy}
          aria-pressed={row.zoneId === selected} data-testid={'atlas-zone-' + row.zoneId}
          onClick={() => choose(row.zoneId)}
          className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-raise px-3 py-2 text-left hover:bg-raise-2 aria-pressed:border-human aria-pressed:bg-human/10">
          <span className="font-bold [overflow-wrap:anywhere]">{row.name}</span>
          <span className="text-xs text-muted">{row.online} / {row.capacity} · {!row.isOpen ? '维护中' : row.online >= row.capacity ? '已满' : '开放'}</span>
        </button>)}
      </div>
      <footer className="mt-auto grid gap-2 border-t border-line pt-2">
        <p>余额 <b className="text-mp-new">{snapshot.mp} MP</b> · 入区 {rules.entryCost} MP</p>
        {failed && <p role="alert" className="text-danger">{describeFailure(refreshState.failure)}</p>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <p role="status" className="text-xs text-muted">{reason ?? '确认后扣除入区费用，由服务器安排落点。'}</p>
        <PixelButton data-testid="atlas-confirm" pending={busy} disabled={reason !== null}
          className="bg-human! font-bold! text-[#1d1206]! disabled:bg-raise! disabled:text-muted!"
          onClick={() => { if (zone && !reason) enter?.(zone.zoneId) }}>
          确认进入{zone ? ' ' + zone.name : ''}
        </PixelButton>
      </footer>
    </PixelPanel>
  </section>
}

export function CampusAtlas(props: CampusAtlasProps) {
  return props.kind === 'preview' ? <AtlasPreview key={String(!!props.guest)} {...props} /> : <AtlasPicker {...props} />
}
