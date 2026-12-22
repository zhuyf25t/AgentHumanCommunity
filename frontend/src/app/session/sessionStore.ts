import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { Failure } from '../../platform/http/Failure'
import type { SessionState } from './SessionState'

type Source = 'action' | 'check'
type Listener = (next: SessionState, previous: SessionState, source: Source) => void
const listeners = new Set<Listener>()
// lapsed：本来登录着，检查时才发现登录已失效。自己登出不算。
const session = createStore<{ state: SessionState; version: number; lapsed: boolean }>(() => ({
  state: { kind: 'loading' },
  version: 0,
  lapsed: false
}))

export function useSession(): SessionState {
  return useStore(session, current => current.state)
}

export function useSessionLapsed(): boolean {
  return useStore(session, current => current.lapsed)
}

export function getSessionSnap(): SessionState {
  return session.getState().state
}

export function getSessionVersion(): number {
  return session.getState().version
}

export function setSession(next: SessionState, source: Source = 'action'): void {
  const { state: previous, version, lapsed: before } = session.getState()
  // Same-account login renews the session. A passive check of that account only updates its details.
  const continuing = source === 'check' && next.kind === 'signedIn' &&
    previous.kind === 'signedIn' && previous.actor.account.id === next.actor.account.id
  const renew = !continuing && (previous.kind === 'signedIn' || next.kind === 'signedIn' ||
    source === 'action' || next.kind === 'loading')
  const state: SessionState = next.kind === 'signedIn'
    ? Object.freeze({ kind: next.kind, actor: Object.freeze({
        ...next.actor, account: Object.freeze({ ...next.actor.account })
      }) })
    : Object.freeze({ ...next })
  const lapsed = source === 'check' && next.kind !== 'signedIn' &&
    (previous.kind === 'signedIn' ? next.kind === 'anonymous' : before)
  session.setState({ state, version: renew ? version + 1 : version, lapsed })
  for (const notify of listeners) notify(state, previous, source)
}

export function retrySession(): void {
  setSession({ kind: 'loading' }, 'check')
}

export function isAccount(owner: AccountId, version: number): boolean {
  const current = session.getState()
  return current.version === version && current.state.kind === 'signedIn' &&
    current.state.actor.account.id === owner
}

export function expireSession(failure: Failure, owner: AccountId, version: number): boolean {
  if (failure.kind !== 'command' || failure.error.kind !== 'Unauthenticated' ||
      !isAccount(owner, version)) return false
  setSession({ kind: 'anonymous' }, 'check')
  return true
}

export function onSessionChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
