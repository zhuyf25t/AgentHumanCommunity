import { useCallback, useEffect, useRef } from 'react'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import { getSessionVersion, isAccount, onSessionChange } from '../../app/session/sessionStore'

function nextPollDelay(intervalMs: number, failures: number): number {
  return failures ? Math.min(30_000, 5_000 * 2 ** (failures - 1)) : intervalMs
}

export function useVisiblePoll(
  key: AccountId | null,
  intervalMs: number,
  poll: (current: () => boolean) => Promise<boolean | 'transport'>
): () => void {
  const refresh = useRef<(() => void) | null>(null)
  const version = getSessionVersion()
  useEffect(() => {
    if (!key) return
    let timer: number | undefined
    let running = false
    let requested = false
    let stopped = false
    let disposed = false
    let generation = 0
    let failures = 0

    const active = () => !disposed && isAccount(key, version)
    const visible = () => active() && document.visibilityState === 'visible'
    async function run() {
      if (running || stopped || !visible()) return
      running = true
      requested = false
      const started = ++generation
      const current = () => started === generation && visible()
      const result = await poll(current).catch(() => 'transport')
      running = false
      if (requested) {
        void run()
        return
      }
      if (!current()) return
      if (result === false) {
        stopped = true
        return
      }
      failures = result === 'transport' ? failures + 1 : 0
      timer = window.setTimeout(run, nextPollDelay(intervalMs, failures))
    }
    function invalidate() {
      window.clearTimeout(timer)
      generation++
      requested = false
    }
    function request() {
      if (!active()) return
      invalidate()
      stopped = false
      requested = true
      void run()
    }
    function onVisibilityChange() {
      if (!visible()) invalidate()
      else if (!stopped) request()
    }
    refresh.current = request
    const unsubscribe = onSessionChange(() => { if (!active()) invalidate() })
    document.addEventListener('visibilitychange', onVisibilityChange)
    queueMicrotask(() => { if (!generation) void run() })
    return () => {
      disposed = true
      invalidate()
      refresh.current = null
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [key, version, intervalMs, poll])
  return useCallback(() => { refresh.current?.() }, [])
}
