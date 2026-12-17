import { useCallback, useEffect, useRef } from 'react'
import { GetAsksAPI } from '../../apis/agent/asks/GetAsksAPI'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import { expireSession, getSessionVersion, isAccount } from '../../app/session/sessionStore'
import { useVisiblePoll } from '../../platform/browser/useVisiblePoll'
import { getLiveWorldSnap, subscribeLiveWorld } from '../world/stores/liveWorldStore'
import { beginAskRead, getAsksSnap, removeAsk, useAsks } from './askStore'

export function useLoadAsks(accountId: AccountId | null): void {
  const version = getSessionVersion()
  const asks = useAsks()
  const wake = useRef<(() => void) | null>(null)
  const load = useCallback(async (current: () => boolean): Promise<boolean | 'transport'> => {
    if (!accountId || !isAccount(accountId, version)) return false
    const finish = beginAskRead()
    const result = await new GetAsksAPI().send()
    if (!current() || !isAccount(accountId, version)) return false
    if (result.kind === 'failed') {
      if (expireSession(result.failure, accountId, version)) return false
      return result.failure.kind === 'transport' ? 'transport' : true
    }
    const now = Date.now()
    if (!finish(result.result.filter(ask => Date.parse(ask.expiresAt) > now))) wake.current?.()
    return true
  }, [accountId, version])
  // 可见时定期校正，在途请求遇到多个推送只安排一次补读。
  const refresh = useVisiblePoll(accountId, 60_000, load)
  wake.current = refresh

  useEffect(() => {
    if (!accountId) return
    let connection = getLiveWorldSnap().connection
    return subscribeLiveWorld(() => {
      const live = getLiveWorldSnap()
      const previous = connection
      connection = live.connection
      if (live.accountId === accountId && previous.kind !== 'live' && connection.kind === 'live' &&
          isAccount(accountId, version)) refresh()
    })
  }, [accountId, version, refresh])

  useEffect(() => {
    if (!accountId || !asks.length) return
    let timer: number | undefined
    function check() {
      window.clearTimeout(timer)
      if (!accountId || !isAccount(accountId, version)) return
      const now = Date.now()
      let due = Infinity
      for (const item of getAsksSnap()) {
        const expiry = Date.parse(item.expiresAt)
        if (expiry <= now) removeAsk(item.id)
        else due = Math.min(due, expiry)
      }
      if (Number.isFinite(due)) timer = window.setTimeout(check, Math.min(2_147_483_647, due - now))
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.clearTimeout(timer)
    }
  }, [accountId, version, asks])
}
