import type { ReactNode } from 'react'
import type { Circle } from '@/apis/social/objects/circles/Circle'
import type { MapMeta } from '@/apis/world/objects/campus/MapMeta'
import type { Tile } from '@/apis/world/objects/Tile'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { describeFailure } from '@/platform/http/describeFailure'
import { crowdDotPx, crowdNote, nearestCrowd } from '../../functions/map/crowds'
import { minimapHeightPx } from '../../functions/map/mapProjection'
import type { useCrowds } from '../../hooks/useCrowds'
import { useMapMarkers } from '../../hooks/useMapMarkers'
import { usePanelFoot } from '../../hooks/usePanelFoot'
import type { SceneArt } from '../../objects/map/SceneArt'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { TerrainPreview } from '../TerrainPreview'

type Props = {
  map: MapMeta | null
  grid: TerrainGrid | null
  art: SceneArt | null
  you: Tile | null
  crowds: ReturnType<typeof useCrowds> | null
  circles?: readonly Circle[]
  openMap: () => void
  children?: ReactNode
}

export function MinimapCorner({ map, grid, art, you, crowds, openMap, circles: preview, children }: Props) {
  const panel = usePanelFoot('--map-foot')
  const snapshot = crowds?.snapshot
  const command = crowds?.command
  const { data, groups, circles, position } = useMapMarkers(map, snapshot, preview)
  const nearest = nearestCrowd(groups, you)
  const height = minimapHeightPx(map)
  const overlapsCircle = map && you && circles.some(({ circle }) =>
    Math.abs(you.x - circle.center.x) * 180 < 9 * map.width &&
    Math.abs(you.y - circle.center.y) * (height - 4) < 9 * map.height)
  const youSize = overlapsCircle ? 'size-1 border' : 'size-2.5 border-2'

  // 窄屏或矮屏放不下小地图时只收起画面，各个按键仍留在同一角。
  return <PixelPanel ref={panel} className="hud-scale absolute top-3 right-3 z-10 w-[198px] p-1.5 text-[11px] @max-[540px]:w-[72px] @max-[540px]:p-1 [@media(max-height:480px)]:w-[72px] [@media(max-height:480px)]:p-1">
    <PixelButton data-testid="minimap-compact" onClick={openMap} disabled={!map} aria-label="打开本场景大地图"
      className="min-h-11 w-full flex-col gap-0.5 px-1! text-[11px]! @min-[540px]:[@media(min-height:481px)]:hidden!">
      <PixelIcon name="map" className="size-4" />地图
    </PixelButton>
    <div data-testid="minimap" className="@max-[540px]:hidden [@media(max-height:480px)]:hidden">
    <button type="button" data-testid="minimap-open" onClick={openMap} disabled={!map}
      aria-label="打开本场景大地图" title="点击或按 M 打开大地图"
      className="relative block w-[184px] cursor-zoom-in overflow-hidden rounded-[3px] border-2 border-edge bg-[#e9e6d3]"
      style={{ height }}>
      {grid && art && grid.scene === map?.scene &&
        <TerrainPreview grid={grid} art={art} testId="minimap-canvas" />}
      {circles.map(({ circle, style, label, pos }) =>
        <span key={circle.id} role="img" aria-label={label} data-testid="minimap-circle"
          data-circle={circle.id} data-phase={circle.phase.kind} title={label}
          className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 border-2"
          style={{ ...pos, borderColor: style.color, backgroundColor: style.dashed ? 'transparent' : style.color }} />)}
      {groups.map(({ center, count }) =>
        <span key={[center.x, center.y].join(',')} data-testid="minimap-crowd" data-count={count}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-edge bg-gold/90"
          style={{ ...position(center), width: crowdDotPx(count), height: crowdDotPx(count) }} />)}
      {map && you && <span data-testid="minimap-you"
        className={'absolute -translate-x-1/2 -translate-y-1/2 rounded-[2px] border-panel-solid bg-human shadow-[0_0_0_1px_var(--color-edge)] ' + youSize}
        style={position(you)} />}
    </button>
    <div className="mt-1 flex justify-between px-0.5">
      <span data-testid="minimap-coords" className="font-hud">{you ? '(' + you.x + ', ' + you.y + ')' : '—'}</span>
      <span className="text-muted">M · 大地图</span>
    </div>
    </div>
    {data && crowds && <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 @max-[540px]:mt-1 @max-[540px]:px-0 [@media(max-height:480px)]:mt-1 [@media(max-height:480px)]:px-0">
      {nearest ? <span data-testid="crowd-arrow" className="@max-[540px]:hidden [@media(max-height:480px)]:hidden" title="打开大地图可以穿越到人群附近">
        <span aria-hidden="true" className="inline-block text-human" style={{ transform: 'rotate(' + nearest.angle + 'deg)' }}>➜</span>
        {' '}{nearest.crowd.count} 人 · {nearest.distance} 格
      </span> : <span className="text-muted @max-[540px]:hidden [@media(max-height:480px)]:hidden">{crowdNote(groups, you, data.invisible)}</span>}
      <button type="button" data-testid="map-invisible" aria-pressed={data.invisible}
        title={data.invisible ? '恢复参与人群统计' : '让别人的小地图不显示你'}
        className="min-h-6 cursor-pointer rounded-[3px] px-1.5 text-muted hover:bg-raise hover:text-text aria-pressed:bg-edge aria-pressed:text-on-human @max-[540px]:min-h-10 @max-[540px]:w-full [@media(max-height:480px)]:min-h-10 [@media(max-height:480px)]:w-full"
        disabled={command?.kind === 'submitting'} onClick={() => crowds.setInvisible(!data.invisible)}>
        {data.invisible ? '隐身中' : '隐身'}
      </button>
    </div>}
    {children}
    {crowds && snapshot?.kind === 'failed' && <p role="alert" className="text-danger">
      {describeFailure(snapshot.failure)} <button type="button" className="underline" onClick={crowds.refresh}>重试</button>
    </p>}
    {command?.kind === 'failed' && <p role="alert" className="text-danger">
      {describeFailure(command.failure)}，请重新点击隐身开关
    </p>}
  </PixelPanel>
}
