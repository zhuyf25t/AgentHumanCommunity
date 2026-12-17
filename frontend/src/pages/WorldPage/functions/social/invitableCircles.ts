import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Relations } from '../../../../apis/social/objects/apiTypes/Relations'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'

export function invitableCircles(
  me: AccountId, target: AccountId, visible: boolean, relations: Relations
): readonly Circle[] {
  if (!visible || me === target || relations.blocked.includes(target)) return []
  return relations.circles.filter(circle => {
    if (!circle.members.includes(me) || circle.members.includes(target)) return false
    if (relations.outgoing.some(i => i.to === target && i.subject.kind === 'ToCircle' &&
      i.subject.circle === circle.id)) return false
    const phase = circle.phase
    switch (phase.kind) {
      case 'Dissolved':
      case 'Proposed': return false
      case 'Forming': return true
      case 'Settled': return phase.openness === 'Open' || circle.creator === me
      default: return phase satisfies never
    }
  })
}
