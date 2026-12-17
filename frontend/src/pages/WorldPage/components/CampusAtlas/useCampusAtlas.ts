import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GetAtlasAPI } from '@/apis/world/campus/GetAtlasAPI'
import type { AtlasSnapshot } from '@/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import type { ZoneId } from '@/apis/world/objects/campus/ZoneId'
import { expireSession, getSessionVersion, isAccount } from '@/app/session/sessionStore'
import type { LiveWorld } from '@/features/world/objects/LiveWorld'
import { getLiveWorldSnap } from '@/features/world/stores/liveWorldStore'
import { getWorldInfoSnap } from '@/features/world/stores/worldStore'
import { subscribeAssets } from '@/platform/art/resources'
import type { CommandState } from '@/platform/async/CommandState'
import type { Resource } from '@/platform/async/Resource'
import type { Failure } from '@/platform/http/Failure'
import type { WorldControl } from '../../objects/WorldControl'
import { selectTravel, travelBusy, type TravelController } from '../../hooks/travel/useTravel'
import { entryReason } from './entryReason'

export function useCampusAtlas(live: LiveWorld, control: WorldControl, travel: TravelController) {
  const { accountId, connection } = live
  const revision = live.gate?.presence.revision
  const scene = live.gate?.presence.scene
  const version = getSessionVersion()
  const scope = useMemo(() => {
    if (!accountId || !revision || connection.kind !== 'live' ||
        connection.view !== 'world' || connection.role === 'Occupied') return null
    return { accountId, connection, revision, scene, version }
  }, [accountId, connection, revision, scene, version])

  const active = useRef(scope)
  const pending = useRef<AbortController | null>(null)
  const verified = useRef<AtlasSnapshot | null>(null)
  const [atlas, setAtlas] = useState<Resource<AtlasSnapshot>>({ kind: 'idle' })
  const [refreshState, setRefreshState] = useState<CommandState<void>>({ kind: 'idle' })

  const current = useCallback((now: LiveWorld) => {
    return scope !== null && active.current === scope && isAccount(scope.accountId, scope.version) &&
      now.accountId === scope.accountId && now.connection === scope.connection &&
      now.gate?.presence.revision === scope.revision && now.gate.presence.scene === scope.scene
  }, [scope])

  useLayoutEffect(() => {
    active.current = scope
    setAtlas({ kind: scope && !scope.scene ? 'loading' : 'idle' })
    setRefreshState({ kind: 'idle' })
    return () => {
      active.current = null
      verified.current = null
      pending.current?.abort()
      pending.current = null
    }
  }, [scope])

  const refresh = useCallback(async () => {
    if (!scope || scope.scene || !current(getLiveWorldSnap())) return
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    verified.current = null
    setRefreshState({ kind: 'submitting' })
    setAtlas(previous => previous.kind === 'ready' ? previous : { kind: 'loading' })
    const result = await new GetAtlasAPI().send(request.signal)
    if (pending.current !== request || !current(getLiveWorldSnap())) return
    pending.current = null
    if (result.kind === 'failed' || result.result.revision !== scope.revision) {
      const failure: Failure = result.kind === 'failed' ? result.failure : {
        kind: 'transport', reason: 'response', message: '所在位置已变化，请刷新片区。'
      }
      if (expireSession(failure, scope.accountId, scope.version)) return
      setRefreshState({ kind: 'failed', failure })
      setAtlas(previous => previous.kind === 'ready' ? previous : { kind: 'failed', failure })
      return
    }
    verified.current = result.result
    setAtlas(result.result.zones.length ? { kind: 'ready', data: result.result } : { kind: 'empty' })
    setRefreshState({ kind: 'succeeded', result: undefined })
  }, [scope, current])

  useEffect(() => {
    if (!scope || scope.scene) return
    void refresh()
    // current.json 在聚焦、CampusChanged 与 30 秒复查时都会回调，包括仅更改开放状态的同一包。
    return subscribeAssets(() => { void refresh() })
  }, [scope, refresh])

  const { state } = travel
  useEffect(() => {
    if (state.kind !== 'failed' || state.selection.target.kind !== 'enter' ||
        state.selection.grant !== scope?.connection || state.selection.expected !== scope.revision) return
    if (state.failure.kind === 'command') void refresh()
  }, [state, scope, refresh])

  async function enter(zoneId: ZoneId) {
    if (atlas.kind !== 'ready' || !control.canTravel || travelBusy(state)) return
    const selection = selectTravel(live, { kind: 'enter', zoneId })
    const snapshot = atlas.data
    function available(now: LiveWorld) {
      const rules = getWorldInfoSnap()?.rules
      const zone = snapshot.zones.find(row => row.zoneId === zoneId)
      return current(now) && !now.gate?.presence.scene && now.gate?.presence.revision === snapshot.revision &&
        verified.current === snapshot && rules !== undefined && zone !== undefined &&
        entryReason(zone, snapshot.mp, rules, control.canTravel) === null
    }
    if (selection && available(getLiveWorldSnap())) await travel.submit(selection, available)
  }

  async function leave() {
    if (!scene || !control.canTravel || travelBusy(state)) return
    const selection = selectTravel(live, { kind: 'leave' })
    if (selection && current(getLiveWorldSnap())) {
      await travel.submit(selection, now => current(now) && now.gate?.presence.scene === scene)
    }
  }

  const visible = scope !== null && !scene && active.current === scope
  const idle: Resource<AtlasSnapshot> = { kind: 'idle' }
  const inactive: CommandState<void> = { kind: 'idle' }
  return {
    atlas: visible ? atlas : idle,
    refreshState: visible ? refreshState : inactive,
    refresh: () => { void refresh() },
    enter, leave
  }
}
