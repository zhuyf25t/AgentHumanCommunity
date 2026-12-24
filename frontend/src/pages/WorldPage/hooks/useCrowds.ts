import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GetCrowdsAPI } from '@/apis/community/GetCrowdsAPI'
import type { CrowdMap } from '@/objects/community/apiTypes/CrowdMap'
import type { AccountId } from '@/objects/identity/AccountId'
import { expireSession, getSessionVersion, isAccount } from '@/system/session/sessionStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '../../stores/world/liveWorldStore'
import type { Resource } from '@/system/async/Resource'
import { useVisiblePoll } from '@/system/browser/useVisiblePoll'
import { isThrottled } from '@/system/api/isThrottled'

export function useCrowds(accountId: AccountId | null) {
  const connection = useLiveWorldSelect(live => live.connection)
  const scene = useLiveWorldSelect(live => live.gate?.presence.scene)
  const revision = useLiveWorldSelect(live => live.gate?.presence.revision)
  const owner = useLiveWorldSelect(live => live.accountId)
  const version = getSessionVersion()
  const scope = useMemo(() => {
    if (!accountId || accountId !== owner || !scene || !revision ||
        connection.kind !== 'live' || connection.view !== 'world' || connection.role === 'Occupied') return null
    return { accountId, scene, revision, connection, version }
  }, [accountId, owner, scene, revision, connection, version])

  const [snapshot, setSnapshot] = useState<Resource<CrowdMap>>({ kind: 'idle' })
  const active = useRef(scope)
  const current = useCallback(() => {
    const live = getLiveWorldSnap()
    return scope !== null && scope === active.current && isAccount(scope.accountId, scope.version) &&
      live.connection === scope.connection && live.accountId === scope.accountId &&
      live.gate?.presence.scene === scope.scene && live.gate.presence.revision === scope.revision
  }, [scope])

  useLayoutEffect(() => {
    active.current = scope
    setSnapshot(scope ? { kind: 'loading' } : { kind: 'idle' })
    return () => { active.current = null }
  }, [scope])

  const poll = useCallback(async (valid: () => boolean): Promise<boolean | 'transport'> => {
    if (!scope || !current()) return false
    const result = await new GetCrowdsAPI().send()
    if (!current() || !valid()) return true
    if (result.kind === 'failed') {
      if (expireSession(result.failure, scope.accountId, scope.version)) return false
      const throttled = isThrottled(result)
      setSnapshot(previous => throttled && previous.kind === 'ready' ? previous : result)
      return result.failure.kind === 'transport' ? 'transport' : true
    }
    if (result.result.scene !== scope.scene) {
      setSnapshot({ kind: 'failed', failure: {
        kind: 'transport', reason: 'response', message: '场景已变更，请重新读取人群。'
      } })
      return 'transport'
    }
    setSnapshot({ kind: 'ready', data: result.result })
    return true
  }, [scope, current])
  const refresh = useVisiblePoll(scope?.accountId ?? null, 10_000, poll)

  const empty: Resource<CrowdMap> = { kind: 'idle' }
  const visible = scope !== null && active.current === scope
  return {
    snapshot: visible ? snapshot : empty,
    refresh
  }
}
