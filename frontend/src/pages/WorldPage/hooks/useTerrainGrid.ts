import { useCallback, useEffect, useState } from 'react'
import { PortalBriefSchema } from '../../../apis/world/objects/apiTypes/campus/PortalBrief'
import type { MapMeta } from '../../../apis/world/objects/campus/MapMeta'
import { getWorldInfoSnap, useWorldInfo } from '../../../features/world/stores/worldStore'
import { describeArtFailure } from '../../../platform/art/describeArtFailure'
import { assetText, readAssets, refreshAssets, registerAssetScenes, type ActiveAssets } from '../../../platform/art/resources'
import { loadSpriteAtlas, subscribeSpriteAtlas } from '../../../platform/art/spriteAtlas'
import { parseStrictJson } from '../../../platform/http/parseStrictJson'
import { loadSceneArt } from '../components/WorldViewport/canvas/paintTerrain'
import { mismatchWith, parseTerrainGrid } from '../functions/map/tiledMap'
import type { SceneArt } from '../objects/map/SceneArt'
import type { TerrainGrid } from '../objects/map/TerrainGrid'

type Scene = { grid: TerrainGrid; art: SceneArt }
type TerrainState =
  | { kind: 'idle' | 'loading' }
  | { kind: 'failed'; reason: string; retry: () => void }
  | ({ kind: 'ready'; warning: string | null } & Scene)

async function loadScene(map: MapMeta, active: ActiveAssets, signal: AbortSignal): Promise<Scene> {
  const { scene } = map
  const { release } = active
  const info = getWorldInfoSnap()
  if (!info || info.release !== release || !info.maps.some(m => m.scene === scene && m.zoneId === map.zoneId))
    throw new Error('场景与地图版本不匹配')
  // 从开发预览返回时，世界快照可能已命中缓存，而资源目录刚刚清空。
  registerAssetScenes(info)
  const [source, doors] = await Promise.all([
    assetText(release, { kind: 'scenes', scene, file: 'map.tmj' }, signal),
    assetText(release, { kind: 'scenes', scene, file: 'portals.json' }, signal)
  ])
  signal.throwIfAborted()
  const portals = PortalBriefSchema.array().safeParse(parseStrictJson(doors))
  if (!portals.success || portals.data.some(portal => !info.maps.some(m =>
    m.scene === portal.destination && m.zoneId === map.zoneId))) throw new Error('地图入口或目的地无效')
  const parsed = parseTerrainGrid(source, release, map, portals.data)
  if (parsed.kind === 'invalid') throw new Error(parsed.reason)
  const [art, atlas] = await Promise.all([loadSceneArt(parsed.grid, signal), loadSpriteAtlas(release)])
  signal.throwIfAborted()
  if (atlas.release !== release || art.scene !== scene || art.release !== release)
    throw new Error('地图与角色图集版本不匹配')
  return { grid: parsed.grid, art }
}

function reuseTerrain(previous: Scene | null, next: Scene): Scene {
  if (!previous) return next
  const { grid } = next
  const old = previous.grid
  if (mismatchWith(old, old.release, grid) || old.portals.size !== grid.portals.size ||
      !grid.cells.every((cell, i) => cell === old.cells[i]) ||
      ![...grid.portals].every(([i, id]) => old.portals.get(i) === id)) return next
  return {
    art: next.art,
    grid: Object.freeze({ ...grid, cells: old.cells, portals: old.portals })
  }
}

export function useTerrainGrid(map: MapMeta | null, active: ActiveAssets | null): TerrainState {
  const info = useWorldInfo()
  const [complete, setComplete] = useState<Scene | null>(null)
  const [failure, setFailure] = useState<{ key: string; reason: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = JSON.stringify([map?.scene, map?.zoneId, active?.release, attempt])
  const retry = useCallback(() => {
    setAttempt(n => n + 1)
    void refreshAssets().catch(() => undefined)
  }, [])
  const last = map && complete && !mismatchWith(complete.grid, complete.grid.release, map) ? complete : null
  const current = last && info?.release === active?.release && last.grid.release === active?.release
  const scene = map?.scene
  useEffect(() => {
    return scene ? subscribeSpriteAtlas(() => undefined) : undefined
  }, [scene])
  useEffect(() => {
    if (!map || failure?.key !== key || current) return
    // 首读允许手动重试。同包校验失败时也等待一个完整周期，避免 410 触发请求循环。
    const timer = window.setTimeout(() => setAttempt(n => n + 1), 30_000)
    return () => window.clearTimeout(timer)
  }, [map, failure, key, current])
  useEffect(() => {
    if (!map) { setComplete(null); setFailure(null); return }
    if (!last) setComplete(null)
    if (current) return
    const batch = new AbortController()
    const { signal } = batch
    async function start(target: MapMeta) {
      if (!active) {
        await refreshAssets()
        return
      }
      if (info?.release !== active.release) throw new Error('正在同步新地图，稍后重试')
      const next = await loadScene(target, active, signal)
      if (signal.aborted || readAssets()?.release !== active.release ||
          getWorldInfoSnap()?.release !== active.release) return
      setComplete(previous => reuseTerrain(previous, next))
      setFailure(null)
    }
    void start(map).catch((cause: unknown) => {
      if (signal.aborted) return
      batch.abort()
      setFailure({ key, reason: describeArtFailure(cause) })
    })
    return () => batch.abort()
  }, [map, info, active, key, last, current])

  if (!map) return { kind: 'idle' }
  const reason = failure?.key === key ? failure.reason : null
  if (last) return { kind: 'ready', ...last, warning: current ? null : reason ?? '正在更新地图' }
  if (reason) return { kind: 'failed', reason, retry }
  return { kind: 'loading' }
}
