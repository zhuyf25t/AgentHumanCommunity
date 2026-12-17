import { useSyncExternalStore } from 'react'
import type { Mp } from '../../../apis/world/objects/avatars/Mp'
import type { Failure } from '../../../platform/http/Failure'
import type { MpLedger } from '../objects/MpLedger'

const listeners = new Set<() => void>()
let ledger: MpLedger | null = null

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

function publish(next: MpLedger | null): void {
  if (ledger === next) return
  if (next) {
    Object.freeze(next.spends)
    Object.freeze(next)
  }
  ledger = next
  for (const notify of listeners) notify()
}

export function getMpLedgerSnap(): MpLedger | null { return ledger }

export function useMpLedger(): MpLedger | null {
  return useSyncExternalStore(subscribe, getMpLedgerSnap)
}

export function resetMp(current: Mp): void {
  publish({ base: current, asOfMs: Date.now(), spends: [] })
}

export function clearMp(): void { publish(null) }

// 记录的是首次发送时刻。已被权威读数覆盖的回执不能再次改动余额。
export function recordSpend(cost: Mp, sentAtMs: number): void {
  if (!ledger || cost <= 0 || !(sentAtMs > ledger.asOfMs)) return
  if (ledger.spends.some(item => item.sentAtMs === sentAtMs && item.cost === cost)) return
  publish({ ...ledger, spends: [...ledger.spends, Object.freeze({ cost, sentAtMs })] })
}

export function refundSpend(cost: Mp, sentAtMs: number): void {
  if (!ledger) return
  const index = ledger.spends.findIndex(item => item.sentAtMs === sentAtMs && item.cost === cost)
  if (index < 0) return
  const spends = ledger.spends.slice()
  spends.splice(index, 1)
  publish({ ...ledger, spends })
}

// 调用方先对照账号、授权和在场版本。本模块仅比较同一账本中的先后顺序。
export function reconcileMpFailure(failure: Failure, sentAtMs: number): void {
  if (ledger && sentAtMs > ledger.asOfMs && failure.kind === 'command' &&
      failure.error.kind === 'NotEnoughMp') resetMp(failure.error.current)
}
