import { useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { AccountId } from '@/apis/identity/objects/AccountId'
import type { ControlChoice } from '@/apis/world/objects/apiTypes/control/ControlChoice'
import { SetDelegationAPI } from '@/apis/world/control/SetDelegationAPI'
import { expireSession, getSessionVersion, isAccount } from '@/app/session/sessionStore'
import { getLiveWorldSnap, useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import type { CommandState } from '@/platform/async/CommandState'

export function useDelegation(accountId: AccountId | null): {
  command: CommandState<void>
  temporarySeconds: number | null
  toggle: () => void
  takeBody: () => void
} {
  const [command, setCommand] = useState<CommandState<void>>({ kind: 'idle' })
  const grant = useLiveWorldSelect(live => live.connection)
  const presence = useLiveWorldSelect(live => live.gate?.presence)
  const expected = presence?.revision
  const version = getSessionVersion()
  const lock = useRef<object | null>(null)

  useLayoutEffect(() => {
    setCommand({ kind: 'idle' })
    return () => { lock.current = null }
  }, [accountId, version, grant, expected])

  const [, tick] = useReducer(n => n + 1, 0)
  const until = presence?.delegation === 'Agent' && presence.manualUntil ? Date.parse(presence.manualUntil) : 0
  const remaining = until - Date.now()
  const temporarySeconds = remaining > 0 ? Math.ceil(remaining / 1000) : null
  useLayoutEffect(() => {
    if (!temporarySeconds) return
    const timer = window.setTimeout(tick, Math.max(1, until - Date.now() - (temporarySeconds - 1) * 1000))
    return () => window.clearTimeout(timer)
  }, [until, temporarySeconds])

  function current() {
    const latest = getLiveWorldSnap()
    return accountId && isAccount(accountId, version) && latest.accountId === accountId &&
      grant.kind === 'live' && grant.view === 'world' && grant.role !== 'Occupied' &&
      latest.connection === grant && latest.gate?.presence.revision === expected
  }

  async function changeDelegation(choice: ControlChoice): Promise<boolean> {
    if (!accountId || !expected || !current() || lock.current) return false
    const token = {}
    lock.current = token
    setCommand({ kind: 'submitting' })
    const outcome = await new SetDelegationAPI({ choice, expected }).send()
    if (outcome.kind === 'failed' && expireSession(outcome.failure, accountId, version)) return false
    if (lock.current !== token || !current()) return false
    lock.current = null
    // HTTP 只反馈操作结果。由 GateChanged 和 RoleChanged 决定控制权及到期时间。
    if (outcome.kind === 'failed') { setCommand(outcome); return false }
    setCommand({ kind: 'succeeded', result: undefined })
    return true
  }
  return {
    command, temporarySeconds,
    toggle: () => { void changeDelegation(presence?.delegation === 'Human' || temporarySeconds ? 'Agent' : 'Human') },
    takeBody: () => { void changeDelegation('Take20') }
  }
}
