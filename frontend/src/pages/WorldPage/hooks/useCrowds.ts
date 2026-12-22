import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GetCrowdsAPI } from '../../../apis/community/crowds/GetCrowdsAPI'
import { SetVisibilityAPI } from '../../../apis/community/crowds/SetVisibilityAPI'
import type { CrowdMap } from '../../../apis/community/objects/apiTypes/CrowdMap'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import { expireSession, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '../../../features/world/stores/liveWorldStore'
import type { CommandState } from '../../../platform/async/CommandState'
import type { Resource } from '../../../platform/async/Resource'
import { useVisiblePoll } from '../../../platform/browser/useVisiblePoll'
import { isThrottled } from '../../../platform/http/isThrottled'
import { othersIn } from '../functions/map/crowds'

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
  const [command, setCommand] = useState<CommandState<void>>({ kind: 'idle' })
  const active = useRef(scope)
  const writing = useRef(false)
  const writes = useRef(0)
  const current = useCallback(() => {
    const live = getLiveWorldSnap()
    return scope !== null && scope === active.current && isAccount(scope.accountId, scope.version) &&
      live.connection === scope.connection && live.accountId === scope.accountId &&
      live.gate?.presence.scene === scope.scene && live.gate.presence.revision === scope.revision
  }, [scope])

  useLayoutEffect(() => {
    active.current = scope
    writing.current = false
    setCommand({ kind: 'idle' })
    setSnapshot(scope ? { kind: 'loading' } : { kind: 'idle' })
    return () => { active.current = null }
  }, [scope])

  const poll = useCallback(async (valid: () => boolean): Promise<boolean | 'transport'> => {
    if (!scope || !current()) return false
    const write = writes.current
    const result = await new GetCrowdsAPI().send()
    if (!current() || !valid() || write !== writes.current) return true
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
    const { crowds, invisible } = result.result
    const me = getLiveWorldSnap().self?.avatar.tile ?? null
    setSnapshot({ kind: 'ready', data: { ...result.result, crowds: othersIn(crowds, me, invisible) } })
    return true
  }, [scope, current])
  const refresh = useVisiblePoll(scope?.accountId ?? null, 10_000, poll)

  async function setInvisible(invisible: boolean) {
    if (!scope || !current() || writing.current || snapshot.kind !== 'ready') return
    writing.current = true
    setCommand({ kind: 'submitting' })
    const result = await new SetVisibilityAPI({ invisible }).send()
    if (!current()) return
    writing.current = false
    if (result.kind === 'failed') {
      if (!expireSession(result.failure, scope.accountId, scope.version)) setCommand(result)
      return
    }
    // 只接受服务器确认的值。写成功前发起的读取不能把它改回去。
    writes.current++
    setSnapshot(previous => ({
      kind: 'ready',
      data: { ...(previous.kind === 'ready' ? previous.data : snapshot.data), invisible: result.result.invisible }
    }))
    setCommand({ kind: 'succeeded', result: undefined })
    refresh()
  }

  const empty: Resource<CrowdMap> = { kind: 'idle' }
  const idle: CommandState<void> = { kind: 'idle' }
  const visible = scope !== null && active.current === scope
  return {
    snapshot: visible ? snapshot : empty,
    command: visible ? command : idle,
    setInvisible: (value: boolean) => { void setInvisible(value) },
    refresh
  }
}
