import { useLayoutEffect, useMemo, useRef } from 'react'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { Mp } from '@/apis/world/objects/avatars/Mp'
import { getLiveWorldSnap, useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { getMpLedgerSnap } from '@/features/world/stores/mpStore'
import { getWorldInfoSnap } from '@/features/world/stores/worldStore'
import { estimateMp } from '../../functions/control/estimateMp'
import { teleportPreview } from '../../functions/control/teleport'
import { worldControl } from '../../functions/control/worldControl'
import type { BigMapState } from '../../objects/BigMapState'
import type { TravelState } from '../../objects/TravelState'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { selectTravel, type TravelController } from './useTravel'

export function useTeleport(
  grid: TerrainGrid | null, rules: GameRules | null, map: BigMapState,
  mp: Mp | null, close: () => void, travel: TravelController
): { state: TravelState; confirm: () => void } {
  const grant = useLiveWorldSelect(live => live.connection)
  const revision = useLiveWorldSelect(live => live.gate?.presence.revision)
  const target = map.kind === 'open' ? map.selected : null
  const selection = useMemo(() => {
    const live = getLiveWorldSnap()
    if (!target || live.connection !== grant || live.gate?.presence.revision !== revision) return null
    return selectTravel(live, { kind: 'teleport', target })
  }, [target, grant, revision])
  const active = useRef<typeof selection>(null)
  useLayoutEffect(() => {
    active.current = selection
    return () => { active.current = null }
  }, [selection])

  const { state } = travel
  useLayoutEffect(() => {
    if (state.kind === 'awaitingWorld' && state.selection === selection) close()
  }, [state, selection, close])

  function confirm() {
    if (!selection || active.current !== selection || !grid || !rules || !target || mp === null) return
    void travel.submit(selection, live => {
      const info = getWorldInfoSnap()
      const ledger = getMpLedgerSnap()
      if (!info || info.release !== grid.release || info.rules !== rules || !ledger) return false
      const now = Date.now()
      const control = worldControl(live, now)
      return teleportPreview(control, grid, target, estimateMp(ledger, now, rules), rules).reason === null
    })
  }
  return {
    state: state.kind === 'failed' && state.selection !== selection ? { kind: 'idle' } : state,
    confirm
  }
}
