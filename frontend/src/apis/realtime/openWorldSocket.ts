import {parseStrictJson} from '../../platform/http/parseStrictJson'
import type {Offline} from './ConnectionState'
import type {WsHandle} from './WsHandle'
import { type TabRole } from './objects/TabRole'
import { ClientFrameSchema, type ClientFrame } from './objects/apiTypes/ClientFrame'
import { ServerFrameSchema, type ServerFrame } from './objects/apiTypes/ServerFrame'

type SocketOptions = {
  view: 'home'|'world'
  onFrame: (frame: ServerFrame) => void
  onState: (state: Offline) => void
  beforeRetry: () => Promise<boolean>
}

export function openWorldSocket(options: SocketOptions & {view:'home'}): Extract<WsHandle,{view:'home'}>
export function openWorldSocket(options: SocketOptions & {view:'world'}): Extract<WsHandle,{view:'world'}>
export function openWorldSocket(options: SocketOptions): WsHandle
export function openWorldSocket(options: SocketOptions): WsHandle {
  const url = new URL(options.view === 'home' ? '/ws?view=home' : '/ws',location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  let current: WebSocket | null = null
  let role: TabRole | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempts = 0
  let closed = false
  let checking = false

  function release() {
    clearTimeout(timer)
    const socket = current
    current = null
    role = null
    if (socket) {
      socket.onmessage = null
      socket.onclose = null
      socket.onerror = null
      socket.close()
    }
  }

  function drop(code: number) {
    if (closed) return
    release()
    if (code === 1003 || code === 1008) {
      close()
      options.onState({kind:'stopped',reason:code === 1008 ? 'policy':'protocol'})
      return
    }
    const retryInMs = Math.min(10_000, 1000 * 2 ** Math.min(4,attempts++))
    options.onState({kind:'lost',retryInMs})
    if (!closed) timer = setTimeout(retry,retryInMs)
  }

  async function retry() {
    if (closed || current || checking) return
    checking = true
    clearTimeout(timer)
    let valid = false
    try { valid = await options.beforeRetry() } catch { valid = false }
    checking = false
    if (closed) return
    if (valid) connect()
    else drop(1013)
  }

  function connect() {
    options.onState({kind:'connecting',attempt:attempts})
    if (closed) return
    let socket: WebSocket
    try { socket = new WebSocket(url) } catch { drop(1013); return }
    current = socket
    timer = setTimeout(() => {
      if (current === socket && !role) drop(1013)
    },10_000)
    socket.onmessage = ({data}) => {
      if (current !== socket) return
      const parsed = decodeFrame(data)
      if (!parsed || (role === null) !== (parsed.kind === 'Welcome')) {
        drop(1003)
        return
      }
      if (parsed.kind === 'Welcome' || parsed.kind === 'RoleChanged') {
        if (options.view === 'home' && parsed.role !== 'Monitor') { drop(1003); return }
        clearTimeout(timer)
        attempts = 0
        role = parsed.role
      }
      options.onFrame(parsed)
    }
    socket.onclose = ({code}) => { if (socket === current) drop(code) }
    // 浏览器随后会派发 close。只在一处进入重连。
    socket.onerror = () => { if (socket === current) socket.close() }
  }

  function send(frame: ClientFrame): boolean {
    if (!current || current.readyState !== WebSocket.OPEN || options.view !== 'world') return false
    if (role !== (frame.kind === 'TakeOver' ? 'Occupied' : 'Pilot')) return false
    const parsed = ClientFrameSchema.safeParse(frame)
    if (!parsed.success) return false
    try { current.send(JSON.stringify(parsed.data)); return true } catch { return false }
  }

  function close() {
    closed = true
    release()
    document.removeEventListener('visibilitychange',wake)
  }
  function wake() {
    if (document.visibilityState === 'visible') void retry()
  }
  function reconnect() { if (current) drop(1013) }

  document.addEventListener('visibilitychange',wake)
  connect()
  return options.view === 'home' ? {view:'home',close,reconnect} : {view:'world',close,reconnect,send}
}

export function decodeFrame(data: unknown): ServerFrame | null {
  if (typeof data !== 'string') return null
  try {
    const input: unknown = parseStrictJson(data)
    const parsed = ServerFrameSchema.safeParse(input)
    return parsed.success ? parsed.data : null
  } catch { return null }
}
