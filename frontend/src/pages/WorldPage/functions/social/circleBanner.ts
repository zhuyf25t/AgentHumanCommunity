import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import type { Tile } from '../../../../apis/world/objects/Tile'
import { insideCircle } from '../../../../features/social/functions/circlePhase'

export function circleBanner(
  me: AccountId, self: Tile | null, nearby: readonly Circle[], radius: number
): { kind: 'member' | 'joinable' | 'visitor'; circle: Circle } | null {
  if (!self) return null
  const distance = (c: Circle) => Math.hypot(self.x - c.center.x, self.y - c.center.y)
  const [circle] = nearby.filter(c => insideCircle(self, c, radius) && c.phase.kind !== 'Dissolved')
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))
  if (!circle) return null
  if (circle.members.includes(me)) return { kind: 'member', circle }
  if (circle.phase.kind === 'Settled' && circle.phase.openness === 'Open') return { kind: 'joinable', circle }
  return { kind: 'visitor', circle }
}
