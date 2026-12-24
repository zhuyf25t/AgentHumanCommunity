import type { CirclePhase } from '@/objects/social/CirclePhase'
import type { CircleStyle } from '../../objects/map/CircleStyle'

export function circleStyle(phase: CirclePhase): CircleStyle | null {
  switch (phase.kind) {
    case 'Proposed': return { color: '#5bbf6a', dashed: true, fillAlpha: 0 }
    case 'Settled': return { color: '#e8c547', dashed: false, fillAlpha: 0.18 }
    case 'Dissolved': return null
  }
}
