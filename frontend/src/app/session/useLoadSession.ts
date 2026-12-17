import { useEffect } from 'react'
import { ActorSchema, type Actor } from '../../apis/identity/objects/Actor'
import { GetMeAPI } from '../../apis/identity/sessions/GetMeAPI'
import type { Outcome } from '../../platform/http/Outcome'
import { getSessionSnap, getSessionVersion, setSession, useSession } from './sessionStore'
import type { SessionState } from './SessionState'

export function humanSession(actor: Actor): Outcome<Actor & { via: 'Human' }> {
  const parsed = ActorSchema.safeParse(actor)
  if (!parsed.success || parsed.data.via !== 'Human') {
    return { kind: 'failed', failure: {
      kind: 'transport', reason: 'response', message: '无法确认人类账号，请重新登录'
    } }
  }
  return { kind: 'succeeded', result: { ...parsed.data, via: 'Human' } }
}

type Check = { state: SessionState; version: number; pending: Promise<boolean>; abort: AbortController }
let check: Check | undefined

export function verifySession(): Promise<boolean> {
  const state = getSessionSnap()
  const version = getSessionVersion()
  if (check?.state === state && check.version === version) return check.pending
  check?.abort.abort()
  const abort = new AbortController()
  const pending = new GetMeAPI().send(abort.signal).then(response => {
    if (abort.signal.aborted || getSessionSnap() !== state || getSessionVersion() !== version) return false
    const outcome = response.kind === 'succeeded' ? humanSession(response.result) : response
    if (outcome.kind === 'succeeded') {
      setSession({ kind: 'signedIn', actor: outcome.result }, 'check')
      return state.kind === 'signedIn' && state.actor.account.id === outcome.result.account.id
    }
    const { failure } = outcome
    if (failure.kind === 'command' && failure.error.kind === 'Unauthenticated') {
      setSession({ kind: 'anonymous' }, 'check')
    } else if (state.kind === 'loading' || state.kind === 'failed' ||
               failure.kind === 'command' || failure.reason === 'response') {
      setSession({ kind: 'failed', failure }, 'check')
    }
    return false
  }).finally(() => {
    if (check?.abort === abort) check = undefined
  })
  check = { state, version, pending, abort }
  return pending
}

export function useLoadSession(): void {
  const state = useSession()
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible') void verifySession()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      check?.abort.abort()
      check = undefined
    }
  }, [])
  useEffect(() => {
    if (state.kind !== 'loading') return
    let current = true
    queueMicrotask(() => {
      if (current && state === getSessionSnap()) void verifySession()
    })
    return () => { current = false }
  }, [state])
}
