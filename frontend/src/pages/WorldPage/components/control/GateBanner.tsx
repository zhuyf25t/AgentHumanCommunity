import { Link } from 'react-router'
import type { AgentGate } from '@/apis/world/objects/control/AgentGate'
import type { GameRules } from '@/apis/world/objects/GameRules'
import { pixelPanelClass } from '@/components/ui/PixelPanel'
import { gateLines } from '../../functions/control/worldControl'

export function GateBanner({ gate, rules }: { gate: AgentGate | null; rules: GameRules | null }) {
  const lines = gateLines(gate, rules)
  if (!gate || !lines.length) return null
  return <aside data-testid="gate-banner" data-blockers={gate.blockers.join(',')} role="status"
    className={pixelPanelClass + ' pointer-events-auto space-y-1 border-agent! px-3 py-2 text-xs leading-snug max-sm:px-2 max-sm:py-1.5 max-sm:leading-4'}>
    <ul>{lines.map(line => <li key={line} data-testid="gate-banner-line">{line}</li>)}</ul>
    {gate.blockers.includes('AgentOffline') &&
      <Link to="/me/agent" data-testid="gate-banner-pair-link" className="inline-block underline underline-offset-2">去配对 Agent</Link>}
  </aside>
}
