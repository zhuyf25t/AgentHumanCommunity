import { create } from 'zustand'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { PlayerCard } from '../../../apis/profile/objects/PlayerCard'
import type { Failure } from '../../../platform/http/Failure'
import type { Outcome } from '../../../platform/http/Outcome'
import type { CardEntry } from '../CardEntry'

const cache = create<ReadonlyMap<AccountId, CardEntry>>(() => new Map())
const refreshMs = 30_000
export const throttledMs = 1_000

export function useCards(): ReadonlyMap<AccountId, CardEntry> {
  return cache()
}

export function getCardsSnap(): ReadonlyMap<AccountId, CardEntry> {
  return cache.getState()
}

export function subscribeCards(listener: () => void): () => void {
  return cache.subscribe(listener)
}

function put(id: AccountId, entry: CardEntry): void {
  cache.setState(cards => new Map(cards).set(id, entry), true)
}

export function rememberCard(card: PlayerCard): void {
  put(card.accountId, { kind: 'known', card, refreshAt: Date.now() + refreshMs, refreshing: false })
}

export function forgetCard(id: AccountId): void {
  const cards = new Map(getCardsSnap())
  if (cards.delete(id)) cache.setState(cards, true)
}

export function clearCards(): void {
  cache.setState(new Map(), true)
}

export function beginCardRead(
  id: AccountId, nowMs: number
): ((result: Outcome<PlayerCard>) => void) | null {
  const entry = getCardsSnap().get(id)
  if (entry?.kind === 'loading' ||
      entry?.kind === 'known' && (entry.refreshing || entry.refreshAt > nowMs) ||
      entry?.kind === 'unknown' && entry.retryAfter > nowMs) return null
  const pending: CardEntry = entry?.kind === 'known' ? { ...entry, refreshing: true } : { kind: 'loading' }
  put(id, pending)
  return result => {
    // 后发的保存、失效、清空、重新读取都会替换对象，旧请求因而不再有写入权。
    if (getCardsSnap().get(id) !== pending) return
    if (result.kind === 'succeeded' && result.result.accountId === id) {
      rememberCard(result.result)
      return
    }
    const failure: Failure = result.kind === 'failed' ? result.failure : {
      kind: 'transport', reason: 'response', message: '返回的名片与请求账号不符'
    }
    // 还没有名字可显示的人尽快再问；已有旧名片的不急。
    const delay = failure.kind === 'command' && failure.error.kind === 'RateLimited'
      ? Math.max(pending.kind === 'known' ? refreshMs : throttledMs, failure.error.retryAfterMs) : refreshMs
    const retryAfter = Date.now() + delay
    put(id, pending.kind === 'known'
      ? { ...pending, refreshing: false, refreshAt: retryAfter }
      : { kind: 'unknown', failure, retryAfter })
  }
}
