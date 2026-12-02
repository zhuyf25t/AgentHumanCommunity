import { useEffect, useLayoutEffect, useReducer } from "react";
import type { GameRules } from "@/infrastructure/contract";
import { useLiveWorldSelect } from "@/shared/stores/liveWorldStore";
import { rebaseMp, useMpLedger } from "@/shared/stores/mpStore";
import { estimateMp } from "../functions/circles";

export function useMpEstimate(rules: GameRules | null): number {
  const self = useLiveWorldSelect((state) => state.self);   // 不订阅逐帧变化的 localPos（065 r3）
  const ledger = useMpLedger();
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const active = self !== null && rules !== null;

  useLayoutEffect(() => {
    if (self) rebaseMp(self.mp);
  }, [self]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [active]);

  if (!rules || !self || !ledger) return self?.mp ?? 0;
  return estimateMp(ledger, Date.now(), rules);
}
