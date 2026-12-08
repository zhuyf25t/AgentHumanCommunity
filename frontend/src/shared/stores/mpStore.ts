import { create } from "zustand";
import { getWorldInfoSnap } from "./worldStore";

export type MpLedger = { base: number; baseAt: number; spent: number } | null;

const store = create<{ ledger: MpLedger }>(() => ({ ledger: null }));
export const useMpLedger = (): MpLedger => store((state) => state.ledger);
export const getMpLedgerSnap = (): MpLedger => store.getState().ledger;

export function rebaseMp(mp: number, nowMs = Date.now()): void {
  store.setState({ ledger: { base: mp, baseAt: nowMs, spent: 0 } });
}

export function resetMp(current: number, nowMs = Date.now()): void {
  rebaseMp(current, nowMs);
}

export function recordSpend(cost: number, sentAtMs: number): void {
  const ledger = getMpLedgerSnap();
  if (!ledger || ledger.baseAt >= sentAtMs) return;
  let baseAt = ledger.baseAt;
  const rules = getWorldInfoSnap()?.rules;
  if (rules && rules.mpRegenPerSec > 0) {
    // 满槽以后经过的时间不能抵扣本次消耗。保留上次 Status 的 MP 与累计支出。
    const timeToFull = 1000 * (rules.mpMax - ledger.base + ledger.spent) / rules.mpRegenPerSec;
    baseAt = Math.max(baseAt, Date.now() - timeToFull);
  }
  store.setState({ ledger: { ...ledger, baseAt, spent: ledger.spent + cost } });
}

/** 点击时已先扣（recordSpend 用同一个 sentAtMs），请求失败时退回。
 * 若之后已收到 Status，账本已是服务器的真值，不再退。 */
export function refundSpend(cost: number, sentAtMs: number): void {
  const ledger = getMpLedgerSnap();
  if (!ledger || ledger.baseAt >= sentAtMs) return;
  store.setState({ ledger: { ...ledger, spent: Math.max(0, ledger.spent - cost) } });
}
