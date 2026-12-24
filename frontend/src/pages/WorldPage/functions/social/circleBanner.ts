import type { AccountId } from '@/objects/identity/AccountId'
import type { Circle } from '@/objects/social/Circle'
import type { Tile } from '@/objects/world/Tile'
import { insideCircle } from '@/pages/functions/social/circlePhase'

export function circleBanner(
  me: AccountId, self: Tile | null, nearby: readonly Circle[], radius: number
): { kind: 'member' | 'joinable'; circle: Circle } | null {
  if (!self) return null
  const distance = (c: Circle) => Math.hypot(self.x - c.center.x, self.y - c.center.y)
  const [circle] = nearby.filter(c => insideCircle(self, c, radius) && c.phase.kind !== 'Dissolved')
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))
  if (!circle) return null
  return { kind: circle.members.includes(me) ? 'member' : 'joinable', circle }
}
