import {useLayoutEffect, useMemo, useRef, useState} from 'react'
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
  const [attempt,setAttempt] = useState(0)
  const denied = useRef({count:0, welcomedAt:0})
  useLayoutEffect(() => {
    let cancelled = false
    let stop: (() => void) | undefined
    let timer: number | undefined
    // 服务端繁忙时，来不及复核登录也会以 1008 断开。登录仍有效就退避重连，失效则由会话状态接管。
    function reconnect() {
      const record = denied.current
      if (Date.now() - record.welcomedAt > 30_000) record.count = 0
      if (record.count >= 5) return
      timer = window.setTimeout(() => {
        void events.current.beforeRetry().then(valid => { if (valid && !cancelled) setAttempt(n => n + 1) })
      }, 1000 * 2 ** record.count++)
    }
    queueMicrotask(() => {
      if (cancelled) return
      stop = bindLiveWorld({
        accountId, session, view,
        beforeRetry: () => events.current.beforeRetry(),
        onRelay: e => events.current.onRelay?.(e),
        onWelcome: info => { denied.current.welcomedAt = Date.now(); events.current.onWelcome?.(info) },
        onCampusChanged: () => events.current.onCampusChanged?.(),
        onPolicy: () => { events.current.onPolicy?.(); reconnect() }
      })
    })
    return () => { cancelled = true; window.clearTimeout(timer); stop?.() }
  },[accountId,session,view,attempt])
  return useMemo<WorldSender>(() => {
    if (view === 'home' || accountId !== owner || !revision) return {kind:'observe'}
    return senderFor(grant)
  },[view,accountId,owner,grant,revision])
}
