import { useEffect, useMemo } from 'react'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import { GetCardAPI } from '../../apis/profile/GetCardAPI'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../app/session/sessionStore'
import { isThrottled } from '../../platform/http/isThrottled'
import { beginCardRead, getCardsSnap, subscribeCards, throttledMs } from './stores/cardStore'

type Demand = { owner: AccountId; version: number; ids: readonly AccountId[] }

// 头像、弹窗和地图共用读取上限。只保留当前仍挂载的请求方，不缓存排队账号。
const demands = new Set<Demand>()
const maxReaders = 4
let running = 0
let queued = false
let timer: number | undefined
// 人多时名片会用光请求额度。碰上限流就整批歇一下，把额度让给正在做的事。
let resumeAt = 0
let unsubscribe: (() => void) | undefined

function schedule() {
  if (!demands.size || queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    reconcile()
  })
}

function reconcile() {
  window.clearTimeout(timer)
  if (!demands.size || document.visibilityState !== 'visible' || running >= maxReaders) return
  const seen = new Set<AccountId>()
  const now = Date.now()
  if (resumeAt > now) {
    timer = window.setTimeout(schedule, resumeAt - now)
    return
  }
  let due = Infinity
  for (const { owner, version, ids } of demands) {
    if (!isAccount(owner, version)) continue
    for (const id of ids) {
      if (seen.has(id)) continue
      seen.add(id)
      const entry = getCardsSnap().get(id)
      if (entry?.kind === 'loading' || (entry?.kind === 'known' && entry.refreshing)) continue
      const readAt = entry?.kind === 'known' ? entry.refreshAt : entry?.retryAfter ?? now
      if (readAt > now) {
        due = Math.min(due, readAt)
        continue
      }
      const finish = beginCardRead(id, now)
      if (!finish) continue
      running++
      void new GetCardAPI({ accountId: id }).send().then(outcome => {
        if (!isAccount(owner, version)) return
        if (outcome.kind === 'failed' && expireSession(outcome.failure, owner, version)) return
        if (isThrottled(outcome)) resumeAt = Date.now() + throttledMs
        finish(outcome)
      }).finally(() => {
        running--
        schedule()
      })
      if (running >= maxReaders) return
    }
  }
  if (Number.isFinite(due)) timer = window.setTimeout(schedule, Math.min(2_147_483_647, Math.max(0, due - Date.now())))
}

export function usePlayerNames(ids: readonly AccountId[]): void {
  const session = useSession()
  const owner = session.kind === 'signedIn' ? session.actor.account.id : null
  const version = getSessionVersion()
  const sorted = [...new Set(ids)].sort()
  // 账号是规范化的 UUID。仅在展示集合变化时替换订阅。
  const requested = useMemo(() => sorted, [sorted.join(',')])
  useEffect(() => {
    if (!owner || !requested.length) return
    const demand = { owner, version, ids: requested }
    if (!demands.size) {
      unsubscribe = subscribeCards(schedule)
      document.addEventListener('visibilitychange', schedule)
    }
    demands.add(demand)
    schedule()
    return () => {
      demands.delete(demand)
      if (demands.size) schedule()
      else {
        window.clearTimeout(timer)
        resumeAt = 0
        unsubscribe?.()
        unsubscribe = undefined
        document.removeEventListener('visibilitychange', schedule)
      }
    }
  }, [owner, version, requested])
}
