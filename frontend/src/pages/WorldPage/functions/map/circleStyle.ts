import type { CirclePhase } from '../../../../apis/social/objects/circles/CirclePhase'
import type { CircleStyle } from '../../objects/map/CircleStyle'

export function circleStyle(phase: CirclePhase): CircleStyle | null {
  switch (phase.kind) {
    case 'Proposed': return { color: '#5bbf6a', dashed: true, fillAlpha: 0 }
    case 'Forming': return { color: '#5bbf6a', dashed: false, fillAlpha: 0 }
    case 'Settled': return { color: '#e8c547', dashed: false, fillAlpha: phase.openness === 'Open' ? 0.18 : 0.08 }
    case 'Dissolved': return null
  }
}
