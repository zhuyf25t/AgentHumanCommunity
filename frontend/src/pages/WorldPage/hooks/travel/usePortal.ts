import { useLayoutEffect, useRef, useState } from 'react'
import type { Tile } from '@/apis/world/objects/Tile'
import type { PortalBrief } from '@/apis/world/objects/apiTypes/campus/PortalBrief'
import type { LiveWorld } from '@/features/world/objects/LiveWorld'
import { getWorldInfoSnap, useWorldInfo } from '@/features/world/stores/worldStore'
import { describeFailure } from '@/platform/http/describeFailure'
import { nextTile } from '../../functions/control/pilot'
import { portalAt, tileIndex } from '../../functions/map/terrain'
import { visibleTiles } from '../../functions/map/vision'
import type { TravelState } from '../../objects/TravelState'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { selectTravel, type TravelController } from './useTravel'

function sameTile(a: Tile, b: Tile) {
  return a.x === b.x && a.y === b.y
}

function adjacent(grid: TerrainGrid | null, live: LiveWorld): readonly PortalBrief[] {
  const info = getWorldInfoSnap()
  const avatar = live.self?.avatar
  if (!grid || !avatar || !info || grid.release !== info.release ||
      grid.scene !== avatar.scene || live.gate?.presence.scene !== grid.scene) return []
  const visible = visibleTiles(grid, avatar.tile, info.rules.visionRadius)
  const choices: PortalBrief[] = []
  for (const direction of ['N', 'E', 'S', 'W'] as const) {
    const entrance = nextTile(avatar.tile, direction)
    const destination = portalAt(grid, entrance)
    if (!destination || destination === grid.scene || !visible.has(tileIndex(grid, entrance))) continue
    if (info.maps.some(map => map.zoneId === grid.zoneId && map.scene === destination)) {
      choices.push({ entrance, destination })
    }
  }
  return choices
}

export function usePortal(
  grid: TerrainGrid | null, live: LiveWorld, blocked: boolean, travel: TravelController
): {
  choices: readonly PortalBrief[]
  state: TravelState
  notice: string | null
  hint: (entrance: Tile) => void
  confirm: (entrance: Tile) => void
} {
  const info = useWorldInfo()
  const choices = adjacent(grid, live)
  const [hintText, setHintText] = useState<string | null>(null)
  const active = useRef(false)
  const tile = live.self?.avatar.tile
  const revision = live.gate?.presence.revision
  useLayoutEffect(() => {
    active.current = !blocked
    setHintText(null)
    return () => { active.current = false }
  }, [blocked, grid, live.connection, revision, tile?.x, tile?.y])
  const { state } = travel
  let notice = hintText
  if (state.kind === 'failed') {
    const target = state.selection.target
    if (target.kind === 'portal' && choices.some(item => sameTile(item.entrance, target.entrance))) {
      const f = state.failure
      notice = f.kind === 'command' && f.error.kind === 'Conflict' && f.error.reason === 'noFreeLanding'
        ? '门那边暂时没有空位，稍后再试' : describeFailure(f)
    }
  }

  // 点门只提示。提交必须来自对应入口的独立确认按钮。
  function hint(entrance: Tile) {
    if (!blocked) setHintText(choices.some(item => sameTile(item.entrance, entrance))
      ? '请点「通过此门」确认' : '请先走到门的正旁边')
  }
  const authorizations = choices.map(item => ({
    ...item, selection: selectTravel(live, { kind: 'portal', entrance: item.entrance })
  }))
  function confirm(entrance: Tile) {
    const selected = authorizations.find(item => sameTile(item.entrance, entrance))
    if (!selected?.selection || blocked || !active.current || info !== getWorldInfoSnap()) return
    void travel.submit(selected.selection, latest => adjacent(grid, latest).some(item =>
      item.destination === selected.destination && sameTile(item.entrance, selected.entrance)))
  }
  return { choices, state, notice, hint, confirm }
}
