import {useLayoutEffect, useMemo, useRef} from 'react'
import type {LiveOptions} from '../stores/liveWorldStore'
import {bindLiveWorld, senderFor, useLiveWorldSelect} from '../stores/liveWorldStore'
import type {WorldSender} from '../../../apis/realtime/WorldSender'

export function useWorldConnection(options: LiveOptions & {view:'home'}): Extract<WorldSender,{kind:'observe'}>
export function useWorldConnection(options: LiveOptions & {view:'world'}): WorldSender
export function useWorldConnection(options: LiveOptions): WorldSender {
  const {accountId,session,view} = options
  const events = useRef(options)
  const owner = useLiveWorldSelect(live => live.accountId)
  const grant = useLiveWorldSelect(live => live.connection)
  const revision = useLiveWorldSelect(live => live.gate?.presence.revision)
  useLayoutEffect(() => { events.current = options })
  useLayoutEffect(() => {
    let cancelled = false
    let stop: (() => void) | undefined
    queueMicrotask(() => {
      if (cancelled) return
      stop = bindLiveWorld({
        accountId, session, view,
        beforeRetry: () => events.current.beforeRetry(),
        onRelay: e => events.current.onRelay?.(e),
        onWelcome: info => events.current.onWelcome?.(info),
        onCampusChanged: () => events.current.onCampusChanged?.(),
        onPolicy: () => events.current.onPolicy?.()
      })
    })
    return () => { cancelled = true; stop?.() }
  },[accountId,session,view])
  return useMemo<WorldSender>(() => {
    if (view === 'home' || accountId !== owner || !revision) return {kind:'observe'}
    return senderFor(grant)
  },[view,accountId,owner,grant,revision])
}
