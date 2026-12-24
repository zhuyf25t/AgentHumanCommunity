import { useEffect, useReducer } from 'react'
import type { GameRules } from '@/objects/world/GameRules'
import type { Mp } from '@/objects/world/Mp'
import { useMpLedger } from '@/pages/stores/world/mpStore'
import { estimateMp } from '../../functions/control/estimateMp'

export function useMpEstimate(rules: GameRules | null): Mp | null {
  const ledger = useMpLedger()
  const [, tick] = useReducer(n => n + 1, 0)
  const value = ledger && rules ? estimateMp(ledger, Date.now(), rules) : ledger?.base ?? null
  const recovering = value !== null && rules !== null && value < rules.mpMax && rules.mpRegenPerSec > 0
  useEffect(() => {
    if (!recovering) return
    let timer: number | undefined
    function visibility() {
      window.clearInterval(timer)
      if (!document.hidden) {
        tick()
        timer = window.setInterval(tick, 250)
      }
    }
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.clearInterval(timer)
    }
  }, [recovering])
  return value
}
