import {useSyncExternalStore} from 'react'
import type {LiveWorld} from '../objects/LiveWorld'
import type {ConnectionState} from '../../../apis/realtime/ConnectionState'
import type {WorldSender} from '../../../apis/realtime/WorldSender'
import type {WsHandle} from '../../../apis/realtime/WsHandle'
import {applyServerFrame, disconnected, movingAvatar} from '../functions/applyServerFrame'
import {openWorldSocket} from '../../../apis/realtime/openWorldSocket'
import { type AccountId } from '../../../apis/identity/objects/AccountId'
import { type Event } from '../../../apis/realtime/objects/Event'
import { type WorldInfo } from '../../../apis/world/objects/apiTypes/campus/WorldInfo'
import { type Facing } from '../../../apis/world/objects/movement/Facing'
import { WalkSeqSchema, type WalkSeq } from '../../../apis/world/objects/movement/WalkSeq'
import { clearMp, resetMp } from './mpStore'

export type LiveOptions = {
  accountId: AccountId | null
  session: number
  view: 'world'|'home'
  beforeRetry: () => Promise<boolean>
  onRelay?: (event: Event) => void
  onWelcome?: (info: WorldInfo) => void
  onCampusChanged?: () => void
  onPolicy?: () => void
}

let live = disconnected(null,{kind:'idle'})
let release: (() => void) | null = null
let socket: WsHandle | null = null
let lastSeq = 0
const listeners = new Set<() => void>()

function publish(next: LiveWorld, acceptedStatus = false) {
  if (next === live) return
  live = Object.freeze(next)
  Object.freeze(live.connection)
  if (live.gate) {
    Object.freeze(live.gate.presence)
    Object.freeze(live.gate.blockers)
    Object.freeze(live.gate)
  }
  if (!live.self) clearMp()
  else {
    Object.freeze(live.self.avatar.controller)
    Object.freeze(live.self.avatar)
    if (live.self.route) Object.freeze(live.self.route)
    Object.freeze(live.self)
    // 账本通知触发的读取必须已经能看到同一帧的新快照。
    if (acceptedStatus) resetMp(live.self.mp)
  }
  for (const notify of listeners) notify()
}

export function subscribeLiveWorld(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function getLiveWorldSnap(): LiveWorld { return live }
export function useLiveWorld(): LiveWorld {
  return useSyncExternalStore(subscribeLiveWorld,getLiveWorldSnap)
}

// 选择已有引用或原始值，让未变化的订阅者跳过重绘。
export function useLiveWorldSelect<T>(select: (state: LiveWorld) => T): T {
  return useSyncExternalStore(subscribeLiveWorld,() => select(getLiveWorldSnap()))
}

type Connect = (options: Parameters<typeof openWorldSocket>[0]) => WsHandle
export function bindLiveWorld(options: LiveOptions, connect: Connect = openWorldSocket) {
  release?.()
  const {accountId,view} = options
  if (!accountId) return () => {}
  function unbind() {
    if (release !== unbind) return
    const old = socket
    release = null
    socket = null
    publish(disconnected(null,{kind:'idle'}))
    old?.close()
  }
  release = unbind
  const handle = connect({
    view, beforeRetry:options.beforeRetry,
    onState(state) {
      if (release !== unbind) return
      publish(disconnected(accountId,state))
      if (state.kind === 'stopped' && state.reason === 'policy') options.onPolicy?.()
    },
    onFrame(frame) {
      if (release !== unbind || live.accountId !== accountId) return
      if (frame.kind === 'Welcome') lastSeq = 0
      if (frame.kind === 'Status' && frame.resolvedThrough !== undefined &&
          frame.resolvedThrough > lastSeq) return
      const next = applyServerFrame(live,frame,view)
      publish(next, frame.kind === 'Status')
      if (release === unbind && next.connection.kind === 'lost') socket?.reconnect()
      if (release !== unbind || live.gate === null) return
      if (frame.kind === 'Welcome') options.onWelcome?.(frame.info)
      if (frame.kind === 'Relay') options.onRelay?.(frame.event)
      if (frame.kind === 'CampusChanged') options.onCampusChanged?.()
    }
  })
  if (release === unbind) socket = handle
  else handle.close()
  return unbind
}

export function resetLiveWorld() { release?.() }

// 只能取消当前授予。旧 403 不可撤销新的 Pilot。
export function invalidatePilot(grant: ConnectionState): boolean {
  if (live.lease === null || live.connection !== grant) return false
  const pending = socket
  publish(disconnected(live.accountId,{kind:'lost',retryInMs:1000}))
  pending?.reconnect()
  return true
}

export function senderFor(grant: ConnectionState): WorldSender {
  if (grant.kind !== 'live' || live.connection !== grant || grant.role === 'Monitor') return {kind:'observe'}
  if (grant.role === 'Occupied') {
    return {kind:'occupied', takeOver: () =>
      live.connection === grant && socket?.view === 'world' && socket.send({kind:'TakeOver'})}
  }
  const revision = live.gate?.presence.revision
  function move(direction?: Facing): WalkSeq | null {
    if (!revision || live.connection !== grant || socket?.view !== 'world' ||
        live.gate?.presence.revision !== revision || !movingAvatar(live,Date.now())) return null
    const next = WalkSeqSchema.safeParse(lastSeq+1)
    if (!next.success) { invalidatePilot(grant); return null }
    const seq = next.data
    const sent = direction === undefined
      ? socket.send({kind:'StopWalk',revision,seq})
      : socket.send({kind:'Walk',revision,input:{seq,direction}})
    if (sent) lastSeq = seq
    return sent ? seq : null
  }
  return {kind:'pilot',walk:move,stop:()=>move()}
}
