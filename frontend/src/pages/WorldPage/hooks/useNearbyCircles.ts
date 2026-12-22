import { useCallback, useLayoutEffect, useRef } from 'react'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import { GetNearbyCirclesAPI } from '../../../apis/social/circles/GetNearbyCirclesAPI'
import type { Tile } from '../../../apis/world/objects/Tile'
import { expireSession, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '../../../features/world/stores/liveWorldStore'
import { useVisiblePoll } from '../../../platform/browser/useVisiblePoll'
import { isThrottled } from '../../../platform/http/isThrottled'
import { getNearbyState, setNearby } from '../circleStore'

export function useNearbyCircles(accountId: AccountId | null, tile: Tile | null): () => void {
  const connection = useLiveWorldSelect(s => s.connection)
  const revision = useLiveWorldSelect(s => s.gate?.presence.revision)
  const scene = useLiveWorldSelect(s => s.gate?.presence.scene)
  const attached = useLiveWorldSelect(s => s.accountId)
  const version = getSessionVersion()
  const owner = accountId && accountId === attached && tile && scene && revision &&
    connection.kind === 'live' && connection.view === 'world' && connection.role !== 'Occupied'
    ? accountId : null
  const last = useRef<{ tile: Tile; at: number } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }, [])

  useLayoutEffect(() => {
    last.current = null
    setNearby(owner ? { kind: 'loading' } : { kind: 'idle' })
    return () => {
      cancel()
      setNearby({ kind: 'idle' })
    }
  }, [owner, connection, version, scene, revision, cancel])

  const validTile = useCallback(() => {
    const live = getLiveWorldSnap()
    if (!owner || !isAccount(owner, version) || live.connection !== connection ||
        live.accountId !== owner || live.gate?.presence.revision !== revision ||
        live.gate?.presence.scene !== scene || live.self?.avatar.scene !== scene) return null
    return live.self?.avatar.tile ?? null
  }, [owner, version, connection, revision, scene])

  const poll = useCallback(async (current: () => boolean) => {
    const start = validTile()
    if (!owner || !start) return false
    cancel()
    last.current = { tile: start, at: performance.now() }
    const response = await new GetNearbyCirclesAPI().send()
    if (!current() || !validTile()) return false
    if (response.kind === 'succeeded') {
      setNearby({ kind: 'ready', data: response.result.filter(c => c.scene === scene) })
      return true
    }
    const { failure } = response
    if (expireSession(failure, owner, version)) return false
    if (failure.kind === 'command' && failure.error.kind === 'Conflict' &&
        failure.error.reason === 'notInWorld') {
      setNearby({ kind: 'idle' })
      return true
    }
    // 换场景或重连时早已清回 loading，所以此刻的 ready 必属于眼前这个场景。留住它，圈里的人才能接着说话。
    if (isThrottled(response)) {
      if (getNearbyState().kind !== 'ready') setNearby({ kind: 'failed', failure })
      return 'transport'
    }
    setNearby({ kind: 'failed', failure })
    return failure.kind === 'transport' ? 'transport' : true
  }, [validTile, owner, version, cancel, scene])
  const refresh = useVisiblePoll(owner, 30_000, poll)

  useLayoutEffect(() => {
    if (!owner || !tile || !last.current) return
    function moved() {
      const latest = validTile()
      const origin = last.current?.tile
      return latest && origin && Math.hypot(latest.x - origin.x, latest.y - origin.y) >= 4
    }
    if (!moved()) return
    const wait = Math.max(0, 1_000 - (performance.now() - last.current.at))
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      if (moved() && !document.hidden) refresh()
    }, wait)
    return cancel
  }, [owner, tile?.x, tile?.y, validTile, refresh, cancel])

  return useCallback(() => {
    cancel()
    refresh()
  }, [cancel, refresh])
}
