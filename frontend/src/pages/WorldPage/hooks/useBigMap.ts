import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import type { MapMeta } from '../../../apis/world/objects/campus/MapMeta'
import { TileSchema, type Tile } from '../../../apis/world/objects/Tile'
import { useLiveWorldSelect } from '../../../features/world/stores/liveWorldStore'
import { isPhone } from '../../../platform/browser/useMediaQuery'
import { worldKey } from '../functions/control/worldKeys'
import type { BigMapState } from '../objects/BigMapState'

const closed: BigMapState = { kind: 'closed' }

export function useBigMap(enabled: boolean, map: MapMeta | null) {
  const connection = useLiveWorldSelect(live => live.connection)
  const revision = useLiveWorldSelect(live => live.gate?.presence.revision)
  const owner = useLiveWorldSelect(live => live.accountId)
  const scene = map?.scene
  const width = map?.width
  const height = map?.height
  // 同场景仅换图时保留选点。重新授权或换场时在本次渲染就撤下旧地图。
  const scope = useMemo(() => ({ enabled, scene, width, height, connection, revision, owner }),
    [enabled, scene, width, height, connection, revision, owner])
  const [view, setView] = useState<{ scope: typeof scope; state: BigMapState }>({ scope, state: closed })
  const state = view.scope === scope ? view.state : closed
  useLayoutEffect(() => {
    setView(previous => previous.scope === scope ? previous : { scope, state: closed })
  }, [scope])

  const close = useCallback(() => {
    setView(previous => previous.scope === scope && previous.state.kind === 'open'
      ? { scope, state: closed } : previous)
  }, [scope])
  const toggle = useCallback(() => {
    if (!scope.enabled || !scope.scene) return
    const zoom = isPhone() ? 3 : 1
    setView(previous => previous.scope !== scope ? previous : {
      scope, state: previous.state.kind === 'open' ? closed : { kind: 'open', zoom, selected: null }
    })
  }, [scope])
  const select = useCallback((tile: Tile) => {
    if (!scope.width || !scope.height || tile.x < 0 || tile.y < 0 ||
        tile.x >= scope.width || tile.y >= scope.height) return
    const selected = TileSchema.parse(tile)
    setView(previous => previous.scope === scope && previous.state.kind === 'open'
      ? { scope, state: { ...previous.state, selected } } : previous)
  }, [scope])
  const zoomTo = useCallback((value: number) => {
    if (!Number.isFinite(value)) return
    const zoom = Math.min(6, Math.max(1, value))
    setView(previous => previous.scope === scope && previous.state.kind === 'open'
      ? { scope, state: { ...previous.state, zoom } } : previous)
  }, [scope])

  useLayoutEffect(() => {
    if (!enabled || !scene) return
    function onKey(event: KeyboardEvent) {
      // 其他模态框优先消费快捷键。地图自己的坐标框允许 Esc。
      const modal = document.querySelector('dialog[open]:not([data-testid="big-map"])')
      if (modal) return
      const key = worldKey(event)
      if (key !== 'map' && !(key === 'close' && state.kind === 'open')) return
      event.preventDefault()
      event.stopPropagation()
      if (key === 'close') close()
      else toggle()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled, scene, state.kind, close, toggle])

  return { state, toggle, close, select, zoomTo }
}
