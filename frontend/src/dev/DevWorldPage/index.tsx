import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { useSearchParams } from 'react-router'
import type { MapMeta } from '@/apis/world/objects/campus/MapMeta'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { BigMapOverlay } from '@/pages/WorldPage/components/BigMapOverlay'
import { MinimapCorner } from '@/pages/WorldPage/components/MinimapCorner'
import { pickTile } from '@/pages/WorldPage/components/WorldViewport/functions/pickTile'
import { ScreenReaderList } from '@/pages/WorldPage/components/WorldViewport/ScreenReaderList'
import type { WorldCanvas } from '@/pages/WorldPage/components/WorldViewport/objects/WorldCanvas'
import { useWorldCanvas } from '@/pages/WorldPage/components/WorldViewport/useWorldCanvas'
import { useBigMap } from '@/pages/WorldPage/hooks/useBigMap'
import type { SceneArt } from '@/pages/WorldPage/objects/map/SceneArt'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import { useMediaQuery, WIDE } from '@/platform/browser/useMediaQuery'
import { PreviewCards, PreviewControls, PreviewHud, type Selection } from './PreviewHud'
import type { PreviewSample } from './PreviewSample'
import { PreviewSocial } from './PreviewSocial'
import { previewRules } from './previewRules'
import { usePreviewScene } from './usePreviewScene'
import { usePreviewWalk, type PreviewInput } from './usePreviewWalk'

export default function DevWorldPage(): ReactElement {
  const [search, setSearch] = useSearchParams()
  const [started] = useState(Date.now)
  const { state, retry } = usePreviewScene(search.get('scene'))
  function choose(id: string | null) {
    const next = new URLSearchParams(search)
    if (id === null) next.delete('scene')
    else next.set('scene', id)
    setSearch(next)
  }

  return <main data-testid="dev-world" aria-label="本地预览" className="fixed inset-0 overflow-hidden bg-ground text-text">
    {state.kind === 'ready'
      ? <Preview key={state.scene.grid.scene} {...state.scene} choose={choose}
          bigMap={search.has('bigmap')} cooldown={search.has('cooldown') ? started + 240_000 : null} />
      : <div className="grid h-full place-items-center p-5">
          <PixelPanel className="grid max-w-sm gap-3 p-5">
            <h1 className="font-bold text-human">本地预览</h1>
            {state.kind === 'loading' ? <p role="status">正在载入校园地图…</p> : <>
              <p role="alert">{state.reason}</p>
              <PixelButton onClick={retry}>重试</PixelButton>
              {search.has('scene') && <PixelButton onClick={() => choose(null)}>返回默认场景</PixelButton>}
            </>}
          </PixelPanel>
        </div>}
  </main>
}

function Preview({ grid, art, sample, maps, choose, bigMap, cooldown }: {
  grid: TerrainGrid
  art: SceneArt
  sample: PreviewSample
  maps: readonly MapMeta[]
  choose: (id: string) => void
  bigMap: boolean
  cooldown: number | null
}): ReactElement {
  const wide = useMediaQuery(WIDE)
  const [expanded, setExpanded] = useState(wide)
  const [selection, select] = useState<Selection | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<WorldCanvas>(null)
  const input = useRef<PreviewInput>(null)
  const map = useBigMap(true, grid)
  const opened = useRef(false)
  useLayoutEffect(() => {
    if (opened.current || !bigMap) return
    opened.current = true
    map.toggle()
  }, [bigMap, map.toggle])

  const covered = expanded && !wide
  const paused = !!selection || covered || map.state.kind === 'open'
  const frame = usePreviewWalk(grid, sample, paused, input)
  const view = useWorldCanvas(host, canvas, grid, art, frame)
  const you = frame.self.tile
  const circles = sample.relations.circles

  function inspect(clientX: number, clientY: number) {
    if (paused) return
    const tile = canvas.current?.tileAt(clientX, clientY)
    if (!tile) return
    const actors = [...frame.others, frame.self].map(({ accountId, tile, controller, facing }) =>
      ({ accountId, tile, controller, facing, scene: grid.scene }))
    const hit = pickTile(tile, grid, art, frame.visible, actors, false)
    switch (hit.kind) {
      case 'people': select({ kind: 'cards', ids: hit.ids }); break
      case 'portal': select({ kind: 'point', title: '入口', text: '通往 ' + hit.destination + ' · 仅供本地查看' }); break
      case 'inspect': select({ kind: 'point', title: '查看地点', text: hit.text }); break
      case 'walk': case 'reject': case 'ignore': break
    }
  }

  return <>
    <div inert={covered} className={'@container absolute inset-0 ' + (wide && expanded ? 'right-[360px]!' : '')}>
      <div ref={host} data-testid="world-viewport" className="absolute inset-0"
        onClick={event => inspect(event.clientX, event.clientY)} />
      {view.ready && <ScreenReaderList frame={frame} />}
      {view.error && <PixelPanel role="alert" className="absolute inset-x-3 top-1/2 mx-auto grid max-w-sm gap-2 p-4">
        {view.error}<PixelButton onClick={view.retry}>重新绘制</PixelButton>
      </PixelPanel>}
      <PreviewHud sample={sample} map={grid} maps={maps} choose={choose} cooldown={cooldown}
        openCard={() => select({ kind: 'cards', ids: [sample.self.accountId] })} />
      <MinimapCorner map={grid} grid={grid} art={art} you={you} circles={circles} crowds={null} openMap={map.toggle} />
      <PreviewControls input={input} canInspect={frame.others.length > 0} openMap={map.toggle}
        nearby={() => select({ kind: 'cards', ids: frame.others.map(person => person.accountId) })} />
    </div>
    <PreviewSocial sample={sample} expanded={expanded} onExpanded={setExpanded} />
    {selection && <PreviewCards sample={sample} selection={selection} close={() => select(null)} />}
    {map.state.kind === 'open' && <BigMapOverlay map={grid} grid={grid} art={art} you={you} circles={circles}
      rules={previewRules} crowds={null} mp={null} teleport={null}
      control={{ role: null, delegation: null, avatar: null, away: true, canTravel: false, canMove: false }}
      zoom={map.state.zoom} selected={map.state.selected} select={map.select} zoomTo={map.zoomTo} close={map.close} />}
  </>
}
