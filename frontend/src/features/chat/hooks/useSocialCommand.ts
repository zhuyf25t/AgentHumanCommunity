import { useLayoutEffect, useRef, useState } from 'react'
import { expireSession, getSessionSnap, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import type { CommandState } from '../../../platform/async/CommandState'
import type { Outcome } from '../../../platform/http/Outcome'
import { retryThrottled } from '../../../platform/http/retryThrottled'
import { getLiveWorldSnap } from '../../world/stores/liveWorldStore'
import { reconcileMpFailure } from '../../world/stores/mpStore'

export function useSocialCommand(refresh: () => void): {
  state: CommandState<void>
  run: <T>(request: () => Promise<Outcome<T>>, success?: (value: T) => void) => Promise<void>
  reset: () => void
} {
  const [state, setState] = useState<CommandState<void>>({ kind: 'idle' })
  const busy = useRef(false)
  const mounted = useRef(false)
  const version = getSessionVersion()
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function run<T>(request: () => Promise<Outcome<T>>, success?: (value: T) => void) {
    const session = getSessionSnap()
    if (busy.current || !mounted.current || session.kind !== 'signedIn' || version !== getSessionVersion()) return
    const owner = session.actor.account.id
    busy.current = true
    setState({ kind: 'submitting' })
    const start = getLiveWorldSnap()
    const sentAtMs = Date.now()
    try {
      const response = await retryThrottled(request, () => isAccount(owner, version))
      if (!isAccount(owner, version)) return
      if (response.kind === 'failed') {
        if (expireSession(response.failure, owner, version)) return
        const now = getLiveWorldSnap()
        if (now.accountId === owner && now.connection === start.connection &&
            now.gate?.presence.revision === start.gate?.presence.revision)
          reconcileMpFailure(response.failure, sentAtMs)
        if (mounted.current) setState(response)
        if (response.failure.kind === 'command') refresh()
      } else {
        // 离开原行后，收回成员权限等全局副作用仍须完成。
        success?.(response.result)
        if (mounted.current) setState({ kind: 'succeeded', result: undefined })
        refresh()
      }
    } finally {
      busy.current = false
    }
  }
  return { state, run, reset: () => { if (!busy.current) setState({ kind: 'idle' }) } }
}
