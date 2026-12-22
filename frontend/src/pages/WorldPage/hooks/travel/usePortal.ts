import { useLayoutEffect, useRef, useState } from 'react'
import type { Tile } from '@/apis/world/objects/Tile'
import type { PortalBrief } from '@/apis/world/objects/apiTypes/campus/PortalBrief'
import type { LiveWorld } from '@/features/world/objects/LiveWorld'
import { getWorldInfoSnap, useWorldInfo } from '@/features/world/stores/worldStore'
import { describeFailure } from '@/platform/http/describeFailure'
import { nextTile } from '../../functions/control/pilot'
import { doorstep } from '../../functions/map/doorstep'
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

type Heading = { entrance: Tile; stand: Tile; grid: TerrainGrid; grant: LiveWorld['connection'] }

export function usePortal(
  grid: TerrainGrid | null, live: LiveWorld, blocked: boolean, travel: TravelController
): {
  choices: readonly PortalBrief[]
  state: TravelState
  notice: string | null
  /** 提示是否在说明问题；正在走路只是进度，不用警示色。 */
  problem: boolean
  /** 点门：在门边就直接过门，否则返回应当走去的门前格。走不到时返回 null 并给出提示。 */
  open: (entrance: Tile) => Tile | null
  cancel: () => void
  confirm: (entrance: Tile) => void
} {
  const info = useWorldInfo()
  const choices = adjacent(grid, live)
  const [hintText, setHintText] = useState<string | null>(null)
  const [heading, setHeading] = useState<Heading | null>(null)
  const walked = useRef(false)
  const active = useRef(false)
  const tile = live.self?.avatar.tile
  const revision = live.gate?.presence.revision
  useLayoutEffect(() => {
    active.current = !blocked
    setHintText(null)
    return () => { active.current = false }
  }, [blocked, grid, live.connection, revision, tile?.x, tile?.y])
  const { state } = travel
  let notice = heading ? '正在走到门前…' : hintText
  let problem = !heading && hintText !== null
  if (state.kind === 'failed') {
    const target = state.selection.target
    if (target.kind === 'portal' && choices.some(item => sameTile(item.entrance, target.entrance))) {
      const f = state.failure
      problem = true
      notice = f.kind === 'command' && f.error.kind === 'Conflict' && f.error.reason === 'noFreeLanding'
        ? '门那边暂时没有空位，稍后再试' : describeFailure(f)
    }
  }

  function open(entrance: Tile): Tile | null {
    cancel()
    if (blocked) return null
    if (choices.some(item => sameTile(item.entrance, entrance))) {
      confirm(entrance)
      return null
    }
    const avatar = live.self?.avatar
    if (!grid || !info || !avatar || avatar.scene !== grid.scene) return null
    const taken = new Set([...live.others.values()].map(other => tileIndex(grid, other.tile)))
    const stand = doorstep(grid, avatar.tile, entrance,
      visibleTiles(grid, avatar.tile, info.rules.visionRadius), taken)
    if (!stand) {
      setHintText('现在走不到那扇门前')
      return null
    }
    setHeading({ entrance, stand, grid, grant: live.connection })
    return stand
  }
  function cancel() {
    setHeading(null)
    setHintText(null)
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
  // 走路本身会更换位置版本，所以只在换连接、换场景或被浮层打断时放弃，到达后用最新授权过门。
  const walking = !!live.self?.route
  const placed = !!live.self
  useLayoutEffect(() => {
    if (!heading) { walked.current = false; return }
    if (blocked || live.connection !== heading.grant || grid !== heading.grid) { setHeading(null); return }
    if (!placed || !tile) return
    if (sameTile(tile, heading.stand)) {
      setHeading(null)
      confirm(heading.entrance)
    } else if (walking) walked.current = true
    else if (walked.current) {
      setHeading(null)
      setHintText('没能走到门前，请再点一次门')
    }
  }, [heading, blocked, live.connection, grid, placed, walking, revision, tile?.x, tile?.y])
  return { choices, state, notice, problem, open, cancel, confirm }
}
