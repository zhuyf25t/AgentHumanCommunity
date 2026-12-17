import { create } from 'zustand'
import type { OwnerAsk } from '../../apis/agent/objects/owner/OwnerAsk'

const asks = create<readonly OwnerAsk[]>(() => [])
// 编号在本次登录内唯一。跨窗口答复后，即使重复的 AskPosted 迟到也不重新展示。
const closed = new Set<OwnerAsk['id']>()
let revision = 0
let latest = 0

function replace(items: readonly OwnerAsk[]) {
  const byId = new Map(items.filter(ask => !closed.has(ask.id)).map(ask => [ask.id, ask]))
  const ordered = [...byId.values()].sort((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt) ||
    a.id.localeCompare(b.id))
  asks.setState(ordered, true)
}

export function useAsks(): readonly OwnerAsk[] {
  return asks()
}

export function getAsksSnap(): readonly OwnerAsk[] {
  return asks.getState()
}

export function addAsk(ask: OwnerAsk): void {
  revision++
  if (closed.has(ask.id)) return
  const items = getAsksSnap()
  if (!items.some(item => item.id === ask.id)) replace([...items, ask])
}

export function removeAsk(id: OwnerAsk['id']): void {
  // 尚未出现在首轮快照里的问题也可能已经由另一个窗口答复。
  revision++
  closed.add(id)
  const items = getAsksSnap()
  if (items.some(item => item.id === id)) asks.setState(items.filter(item => item.id !== id), true)
}

export function clearAsks(): void {
  revision++
  latest++
  closed.clear()
  asks.setState([], true)
}

export function beginAskRead(): (asks: readonly OwnerAsk[]) => boolean {
  const version = revision
  const request = ++latest
  return items => {
    if (version !== revision || request !== latest) return false
    latest++
    replace(items)
    return true
  }
}
