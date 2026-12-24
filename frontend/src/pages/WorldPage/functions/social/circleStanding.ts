import type { Circle } from '@/objects/social/Circle'
import { phaseLabel } from '@/pages/functions/social/circlePhase'
import type { circleBanner } from './circleBanner'

export function circleStanding(kind: NonNullable<ReturnType<typeof circleBanner>>['kind'], circle: Circle, nowMs: number): string {
  return (kind === 'member' ? '你在圈里 · ' : '附近的圈 · ') + phaseLabel(circle.phase, nowMs)
}
