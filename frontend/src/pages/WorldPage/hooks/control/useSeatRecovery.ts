import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AccountId } from '@/objects/identity/AccountId'
import type { ConnectionState } from '@/system/api/realtime/ConnectionState'
import type { WorldSender } from '@/system/api/realtime/WorldSender'
import { useLiveWorldSelect } from '@/pages/stores/world/liveWorldStore'
import { useWorldInfo } from '@/pages/stores/world/worldStore'

const ASK_MS = 800
const GIVE_UP_MS = 6000

// 本文档最近一次独自操控世界的记录。pages 含尚未超时的自己的旧连接，leftAt 为 null 表示仍在操控。
let seat: { accountId: AccountId; pages: number; leftAt: number | null } | null = null
let reclaimed = false

export function resetSeat(): void { seat = null; reclaimed = false }

function openChannel(): BroadcastChannel | null {
  try { return new BroadcastChannel('ahc-world-seat') } catch { return null }
}

/**
 * 去聊天页再回来时，服务端可能还没收到旧连接的关闭消息，会把自己刚离开的那一页当成「另一个窗口」。
 * 仅当以下条件全部成立才自动收回操控，其余情况仍由玩家在提示框里决定：
 * 离开前只有本页在操控；离开时间没有超过服务端的断线判定；世界页只比离开前多一个；同浏览器没有别的世界页应答。
 */
export function useSeatRecovery(accountId: AccountId | null, send: WorldSender): boolean {
  const connection = useLiveWorldSelect(live => live.connection)
  const pages = useLiveWorldSelect(live => live.gate?.presence.worldPages ?? 0)
  const timeoutSec = useWorldInfo()?.rules.connectionTimeoutSec ?? 0
  const [refused, setRefused] = useState<ConnectionState | null>(null)
  const previous = useRef<ConnectionState | null>(null)
  const role = connection.kind === 'live' && connection.view === 'world' ? connection.role : null
  const recovering = send.kind === 'occupied' && refused !== connection &&
    seat !== null && pages <= seat.pages + 1 && seat.accountId === accountId && seat.leftAt !== null &&
    Date.now() - seat.leftAt <= timeoutSec * 1000

  useLayoutEffect(() => {
    // 在线时被改成占用，说明确实有别的窗口接管了，不去抢回。
    if (role === 'Occupied' && previous.current?.kind === 'live') {
      resetSeat()
      setRefused(connection)
    }
    previous.current = connection
  }, [connection, role])

  useLayoutEffect(() => {
    if (role !== 'Pilot' || !accountId) return
    if (pages <= 1) reclaimed = false
    seat = pages <= 1 || reclaimed ? { accountId, pages: Math.max(1, pages), leftAt: null } : null
    return () => { if (seat) seat = { ...seat, leftAt: Date.now() } }
  }, [accountId, role, pages, connection])

  useEffect(() => {
    if (!accountId) return
    const channel = openChannel()
    if (!channel) return
    channel.onmessage = ({ data }) => { if (data === 'ask') channel.postMessage('here') }
    return () => channel.close()
  }, [accountId])

  const takeOver = send.kind === 'occupied' ? send.takeOver : null
  useEffect(() => {
    if (!recovering || !takeOver) return
    const channel = openChannel()
    let answers = 0
    if (channel) {
      channel.onmessage = ({ data }) => { if (data === 'here') answers++ }
      channel.postMessage('ask')
    }
    let timer = window.setTimeout(() => {
      // 本页自己的监听也会应答一次。
      if (answers > 1 || !takeOver()) { setRefused(connection); return }
      reclaimed = true
      timer = window.setTimeout(() => setRefused(connection), GIVE_UP_MS)
    }, ASK_MS)
    return () => { window.clearTimeout(timer); channel?.close() }
  }, [recovering, takeOver, connection])

  return recovering
}
