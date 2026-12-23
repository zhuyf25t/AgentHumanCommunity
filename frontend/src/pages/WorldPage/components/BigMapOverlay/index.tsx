import { useState } from 'react'
import type { Circle } from '@/apis/social/objects/circles/Circle'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { MapMeta } from '@/apis/world/objects/campus/MapMeta'
import type { Mp } from '@/apis/world/objects/avatars/Mp'
import type { Tile } from '@/apis/world/objects/Tile'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { useMediaQuery } from '@/platform/browser/useMediaQuery'
import { teleportFailure, teleportPreview } from '../../functions/control/teleport'
import { landingNear } from '../../functions/map/crowds'
import { beside } from '../../functions/map/doorLabels'
import { parseTileInput } from '../../functions/map/mapProjection'
import { canStand, portalAt } from '../../functions/map/terrain'
import { travelBusy } from '../../hooks/travel/useTravel'
import type { useTeleport } from '../../hooks/travel/useTeleport'
import type { useCrowds } from '../../hooks/useCrowds'
import { useMapDialog } from '../../hooks/useMapDialog'
import { useMapMarkers } from '../../hooks/useMapMarkers'
import type { WorldControl } from '../../objects/WorldControl'
import type { SceneArt } from '../../objects/map/SceneArt'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { TerrainPreview } from '../TerrainPreview'
import { DoorLabels } from './DoorLabels'
import { geometry } from './mapGeometry'
import { useMapViewport } from './useMapViewport'

type Props = {
  map: MapMeta
  grid: TerrainGrid | null
  art: SceneArt | null
  rules: GameRules
  control: WorldControl
  you: Tile | null
  mp: Mp | null
  crowds: ReturnType<typeof useCrowds> | null
  circles?: readonly Circle[]
  zoom: number
  selected: Tile | null
  select: (tile: Tile) => void
  zoomTo: (zoom: number) => void
  teleport: ReturnType<typeof useTeleport> | null
  close: () => void
}

export function BigMapOverlay(props: Props) {
  const { map, art, rules, control, you, mp, crowds, zoom, selected, select, zoomTo, teleport, close } = props
  const dialog = useMapDialog()
  const touch = useMediaQuery('(pointer: coarse)')
  const grid = props.grid?.scene === map.scene && props.grid.release === art?.release && art.scene === map.scene
    ? props.grid : null
  const [x, setX] = useState(selected?.x.toString() ?? '')
  const [y, setY] = useState(selected?.y.toString() ?? '')
  const typed = parseTileInput(x, y, map)
  const pending = !!teleport && travelBusy(teleport.state)
  const [dismissed, setDismissed] = useState(teleport?.state)
  const { groups, circles, position } = useMapMarkers(map, crowds?.snapshot, props.circles)
  const busiest = groups.reduce<typeof groups[number] | null>((first, next) =>
    !first || next.count > first.count ? next : first, null)

  function choose(tile: Tile) {
    if (pending) return
    select(tile)
    setX(String(tile.x))
    setY(String(tile.y))
    setDismissed(teleport?.state)
  }

  const view = useMapViewport(map, zoom, zoomTo, you, choose)
  const g = geometry(map, view.size.width, view.size.height, zoom)
  function locate(tile: Tile) {
    choose(tile)
    view.centerOn(tile)
  }
  function near(center: Tile) {
    locate((grid && landingNear(center, tile => canStand(grid, tile))) ?? center)
  }

  const preview = teleportPreview(control, grid, selected, mp, rules)
  const walkable = selected && grid && canStand(grid, selected)
  const reason = selected && grid && portalAt(grid, selected) ? '回到场景里直接点这扇门就能过去' : preview.reason
  const blockedHere = !selected || !grid ? reason : portalAt(grid, selected) ? '门要走过去' : walkable ? reason : '站不下，换块空地'
  const failure = teleport?.state.kind === 'failed' && teleport.state !== dismissed &&
    teleport.state.selection.target.kind === 'teleport' ? teleportFailure(teleport.state.failure) : null

  return <dialog data-testid="big-map" ref={dialog} aria-label="大地图"
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}
    className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-transparent p-2 text-text open:grid backdrop:bg-[rgb(20_32_32/0.62)] sm:p-4">
    {/* 大屏上窗口跟着界面一起放大。地图那块不套缩放，点选的坐标才准。 */}
    <PixelPanel className="flex h-full max-h-[880px] min-h-0 w-full max-w-[1280px] flex-col overflow-hidden bg-panel-solid! [@media(min-width:2200px)_and_(min-height:1200px)]:max-h-[1180px] [@media(min-width:2200px)_and_(min-height:1200px)]:max-w-[1720px]">
      <header className="hud-scale flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-2 py-2 sm:px-4">
        <h2 className="text-base font-bold">大地图</h2>
        <span className="text-xs text-muted">
          {touch ? '拖动平移 · 双指缩放 · 点按选目的地' : '滚轮缩放 · 拖动平移 · 点击选目的地 · Esc 关闭'}
          {' · '}{zoom.toFixed(2)}×
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <PixelButton className="w-8 px-0!" aria-label="缩小" disabled={zoom <= 1} onClick={() => view.stepZoom('out')}>−</PixelButton>
          <PixelButton className="w-8 px-0!" aria-label="放大" disabled={zoom >= 6} onClick={() => view.stepZoom('in')}>+</PixelButton>
          <PixelButton data-testid="big-map-busiest" disabled={!busiest || pending} onClick={() => busiest && near(busiest.center)}
            title={busiest ? busiest.count + ' 人在这附近' : '暂时没有其他人'}>去人多的地方</PixelButton>
          <PixelButton data-testid="big-map-me" disabled={!you} onClick={() => you && view.centerOn(you)}>回到我</PixelButton>
          <PixelButton onClick={close}>关闭</PixelButton>
        </div>
      </header>
      <div ref={view.viewport} data-testid="big-map-viewport"
        className={'relative min-h-0 flex-1 touch-none overflow-auto overscroll-contain bg-ground select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ' +
          (view.dragging ? 'cursor-grabbing' : 'cursor-grab')}>
        <div className="grid place-items-center" style={{ width: Math.max(view.size.width, g.width), height: Math.max(view.size.height, g.height) }}>
          <div data-testid="big-map-surface" ref={view.surface} style={{ width: g.width, height: g.height }}
            className={'relative overflow-hidden shadow-[0_0_0_1px_var(--color-line)] ' + (view.dragging ? '' : 'cursor-crosshair')}>
            {grid && art && <TerrainPreview grid={grid} art={art} testId="big-map-canvas" />}
            {circles.map(({ circle, style, label, pos }) =>
              <span key={circle.id} title={label} role="img" aria-label={label}
                className="pointer-events-none absolute aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                style={{ ...pos, width: rules.circleRadius * 200 / map.width + '%',
                  borderColor: style.color, borderStyle: style.dashed ? 'dashed' : 'solid' }}>
                <span className="absolute inset-0 rounded-full" style={{ backgroundColor: style.color, opacity: style.fillAlpha }} />
              </span>)}
            {grid && g.width > 0 && <DoorLabels grid={grid} width={g.width} height={g.height} disabled={pending}
              onPick={door => { const step = beside(door, tile => canStand(grid, tile)); if (step) locate(step); else near(door) }} />}
            {groups.map(({ center, count }) =>
              <button key={[center.x, center.y].join(',')} type="button" data-testid="big-map-crowd" data-count={count}
                title={count + ' 人在这附近，点一下选为目的地'} disabled={pending}
                className="absolute grid min-h-5 min-w-5 pointer-coarse:min-h-8 pointer-coarse:min-w-8 pointer-coarse:text-xs -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full border-2 border-edge bg-gold px-1 text-[10px] leading-none font-bold text-edge shadow-[0_0_0_2px_rgb(227_174_60/0.35)]"
                style={position(center)} onPointerDown={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); near(center) }}>{count}</button>)}
            {you && <span className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2" style={position(you)} title="你">
              <span className="absolute top-1/2 left-1/2 size-6 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-human/40 motion-reduce:animate-none" />
              <span className="relative block size-3 rounded-[3px] border-2 border-white bg-human shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" />
              <span className="absolute top-full left-1/2 mt-1 -translate-x-1/2 rounded-[2px] border border-edge bg-panel-solid px-1.5 text-[10px] font-bold text-human">我</span>
            </span>}
            {selected && <span data-testid="big-map-selected" style={position(selected)}
              className={'pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-[4px] border-2 border-dashed ' +
                (walkable ? 'border-mp-new bg-mp-new/20' : 'border-danger bg-danger/20')} />}
            {/* 就地确认：选中落点后不必再去页脚找按钮。横向按落点比例回缩，始终留在图内。 */}
            {selected && teleport && <div className="pointer-events-none absolute z-10 w-max max-w-[220px] cursor-default [&>button]:pointer-events-auto"
              style={{ left: position(selected).left, [selected.y * 2 < map.height ? 'top' : 'bottom']:
                'calc(' + 100 * (selected.y * 2 < map.height ? selected.y + 0.5 : map.height - selected.y - 0.5) / map.height + '% + 16px)',
                transform: 'translateX(-' + 100 * selected.x / map.width + '%)' }}
              onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
              {reason === null && walkable && preview.cost !== null && control.canMove
                ? <PixelButton data-testid="teleport-here" tone="primary" pending={pending} className="min-h-10" onClick={teleport.confirm}>
                  {pending ? '转场中…' : <>穿越到这里 <span className="font-hud text-xs tabular-nums opacity-90">−{Math.ceil(preview.cost * 10) / 10} MP</span></>}
                </PixelButton>
                : <p className="pointer-events-none rounded-[3px] border-2 border-edge bg-panel-solid px-2 py-1 text-xs font-bold text-danger">{blockedHere}</p>}
            </div>}
          </div>
        </div>
      </div>
      <footer className="hud-scale grid max-h-[40dvh] gap-2 overflow-auto border-t border-line p-2 text-sm sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex items-center gap-2" onSubmit={event => {
            event.preventDefault()
            if (typed && !pending) locate(typed)
          }}>
            <label className="flex items-center gap-1.5 text-muted">X
              <input data-testid="coord-x" className="w-16 rounded-control border-2 border-edge/30 bg-field px-2 py-1 font-hud text-text"
                inputMode="numeric" value={x} onChange={e => setX(e.target.value)} />
            </label>
            <label className="flex items-center gap-1.5 text-muted">Y
              <input data-testid="coord-y" className="w-16 rounded-control border-2 border-edge/30 bg-field px-2 py-1 font-hud text-text"
                inputMode="numeric" value={y} onChange={e => setY(e.target.value)} />
            </label>
            <PixelButton type="submit" disabled={!typed || pending}>定位</PixelButton>
          </form>
          <span data-testid="selected-label">目的地 <b className={selected ? 'font-hud' : ''}>{selected ? '(' + selected.x + ', ' + selected.y + ')' : '未选择'}</b></span>
          {teleport && reason && <span className="text-xs text-muted">{reason}</span>}
          {teleport && <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            {preview.cost !== null && <span data-testid="teleport-cost" className="text-muted">
              {/* 费用按距离连续计算：向上取到 0.1 免得少报，余额与 HUD 一样向下取整。 */}
              消耗 <b className="text-mp-new tabular-nums">{Math.ceil(preview.cost * 10) / 10} MP</b>{mp !== null && <> · 现有 {Math.floor(mp)} MP</>}
            </span>}
            <PixelButton data-testid="teleport-confirm" pending={pending}
              tone="primary"
              disabled={reason !== null || preview.cost === null || !walkable || !control.canMove} onClick={teleport.confirm}>
              {pending ? '转场中…' : '确认穿越'}
            </PixelButton>
          </div>}
        </div>
        {failure && <p role="alert" data-testid="teleport-error" className="text-right text-danger">{failure}</p>}
        <span className="text-[11px] text-muted">{map.attribution}{' '}
          <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">地图版权说明</a>
        </span>
      </footer>
    </PixelPanel>
  </dialog>
}
