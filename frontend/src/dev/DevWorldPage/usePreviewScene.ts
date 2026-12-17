import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { z } from 'zod/v3'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { PortalBriefSchema } from '@/apis/world/objects/apiTypes/campus/PortalBrief'
import { WorldInfoSchema } from '@/apis/world/objects/apiTypes/campus/WorldInfo'
import { MapMetaSchema, type MapMeta } from '@/apis/world/objects/campus/MapMeta'
import { loadSceneArt } from '@/pages/WorldPage/components/WorldViewport/canvas/paintTerrain'
import { parseTerrainGrid } from '@/pages/WorldPage/functions/map/tiledMap'
import type { SceneArt } from '@/pages/WorldPage/objects/map/SceneArt'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import { assetText, refreshAssets, registerAssetScenes, setPreviewAssets } from '@/platform/art/resources'
import { loadSpriteAtlas, readSpriteAtlas, subscribeSpriteAtlas } from '@/platform/art/spriteAtlas'
import { parseStrictJson } from '@/platform/http/parseStrictJson'
import { buildPreviewSample } from './buildPreviewSample'
import type { PreviewSample } from './PreviewSample'
import { previewRules } from './previewRules'

const catalogue = z.object({
  release: ReleaseIdSchema,
  maps: z.array(MapMetaSchema).min(1)
}).strict()

type Scene = {
  grid: TerrainGrid
  art: SceneArt
  sample: PreviewSample
  maps: readonly MapMeta[]
}

type Load =
  | { kind: 'loading' }
  | { kind: 'failed'; reason: string }
  | { kind: 'ready'; scene: Scene }

async function load(selected: string | null, signal: AbortSignal): Promise<Scene> {
  const [index, response] = await Promise.all([
    refreshAssets(),
    fetch('/__dev-assets/scenes.json', { cache: 'no-store', signal })
  ])
  if (!response.ok) throw new Error('无法读取本地场景目录，请检查 assets/staging 发行包。')
  const parsed = catalogue.safeParse(parseStrictJson(await response.text()))
  if (!parsed.success) throw new Error('本地场景目录无效或未收录地图。')
  const info = WorldInfoSchema.parse({ ...parsed.data, rules: previewRules })
  const { release, maps } = info
  if (index.release !== release) throw new Error('本地地图已更新，请重新载入。')
  const map = selected === null ? maps[0] : maps.find(entry => entry.scene === selected)
  if (!map) throw new Error('此场景不在本地发行包中。')
  signal.throwIfAborted()
  registerAssetScenes(info)

  const scene = map.scene
  const [text, doors] = await Promise.all([
    assetText(release, { kind: 'scenes', scene, file: 'map.tmj' }, signal),
    assetText(release, { kind: 'scenes', scene, file: 'portals.json' }, signal)
  ])
  const portals = z.array(PortalBriefSchema).safeParse(parseStrictJson(doors))
  if (!portals.success || portals.data.some(portal =>
    !maps.some(target => target.scene === portal.destination && target.zoneId === map.zoneId)))
    throw new Error('本地门表格式错误或目的地不在当前区域。')
  const result = parseTerrainGrid(text, release, map, portals.data)
  if (result.kind === 'invalid') throw new Error(result.reason)
  signal.throwIfAborted()
  const { grid } = result
  const [art, atlas] = await Promise.all([loadSceneArt(grid, signal), loadSpriteAtlas(release)])
  signal.throwIfAborted()
  if (art.scene !== scene || art.release !== release || atlas.release !== release)
    throw new Error('本地场景与形象图集版本不一致。')
  const sample = buildPreviewSample(grid, Date.now(), [...atlas.rows.keys()])
  return { grid, art, sample, maps }
}

export function usePreviewScene(selected: string | null) {
  const [request, setRequest] = useState(0)
  const [state, setState] = useState<Load>({ kind: 'loading' })

  useLayoutEffect(() => {
    setPreviewAssets(true)
    return () => setPreviewAssets(false)
  }, [])
  useLayoutEffect(() => {
    const batch = new AbortController()
    setState({ kind: 'loading' })
    void load(selected, batch.signal).then(scene => {
      if (!batch.signal.aborted) setState({ kind: 'ready', scene })
    }, (error: unknown) => {
      if (batch.signal.aborted) return
      batch.abort()
      const reason = error instanceof Error && !(error instanceof z.ZodError)
        ? error.message : '本地示例数据不符合契约。'
      setState({ kind: 'failed', reason })
    })
    return () => batch.abort()
  }, [selected, request])

  // Keep the same sprite subscription alive while switching scenes.
  const atlas = useSyncExternalStore(subscribeSpriteAtlas, readSpriteAtlas)
  const ready: Load = state.kind === 'ready' && state.scene.grid.release !== atlas?.release
    ? { kind: 'failed', reason: '本地角色图集已切换，请重新载入。' }
    : state
  return { state: ready, retry: () => setRequest(previous => previous + 1) }
}
