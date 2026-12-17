import type { GameRules } from '@/apis/world/objects/GameRules'
import { MpSchema, type Mp } from '@/apis/world/objects/avatars/Mp'
import type { MpLedger } from '@/features/world/objects/MpLedger'

export function estimateMp(
  ledger: MpLedger, nowMs: number, rules: GameRules
): Mp {
  let at = ledger.asOfMs
  let value: number = Math.min(ledger.base, rules.mpMax)
  function recover(until: number): void {
    const elapsed = Math.max(0, until - at) / 1000
    value = Math.min(rules.mpMax, value + elapsed * rules.mpRegenPerSec)
    at = Math.max(at, until)
  }

  for (const spend of ledger.spends) {
    if (spend.sentAtMs > nowMs) break
    recover(spend.sentAtMs)
    value = Math.max(0, value - spend.cost)
  }
  recover(nowMs)
  return MpSchema.parse(value)
}
