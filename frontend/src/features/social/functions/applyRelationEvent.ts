import type { Relations } from '../../../apis/social/objects/apiTypes/Relations'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { SocialEvent } from '../../../apis/social/objects/SocialEvent'
import { invitationKey, sameInvitationTarget } from './invitation'

export function applyRelationEvent(
  current: Relations | null, me: AccountId, event: SocialEvent
): { relations: Relations | null; refresh: boolean } {
  const unchanged = { relations: current, refresh: false }
  const reload = { relations: current, refresh: true }
  switch (event.kind) {
    case 'InvitationSent':
    case 'InvitationClosed': {
      const item = event.invitation
      if (item.to !== me && item.from !== me) return unchanged
      if (!current) return reload
      const direction = item.to === me ? 'incoming' : 'outgoing'
      const existing = current[direction]
      if (event.kind === 'InvitationClosed') {
        const key = invitationKey(item)
        const kept = existing.filter(other => invitationKey(other) !== key)
        return { relations: { ...current, [direction]: kept }, refresh: true }
      }
      // 待送达的搭话没有截止时刻，不能当作已送达的请求显示。
      if ((item.subject.kind === 'Acquaint' || item.subject.kind === 'Promote') &&
          item.expiresAt === undefined) return reload
      const next = existing.filter(other => !sameInvitationTarget(other, item))
      return { relations: { ...current, [direction]: [...next, item] }, refresh: true }
    }
    case 'FriendshipChanged':
      return event.a === me || event.b === me ? reload : unchanged
    case 'CircleChanged': {
      const circle = event.circle
      const member = circle.members.includes(me)
      if (!member && circle.creator !== me && !current?.circles.some(c => c.id === circle.id)) {
        return unchanged
      }
      if (!current) return reload
      const circles = current.circles.filter(c => c.id !== circle.id)
      if (member && circle.phase.kind !== 'Dissolved') circles.push(circle)
      return { relations: { ...current, circles }, refresh: true }
    }
    case 'GroupChanged': {
      const group = event.group
      const member = group.members.includes(me)
      const listed = current?.groups.some(g => g.id === group.id)
      const invited = current?.incoming.some(i => i.subject.kind === 'ToGroup' && i.subject.group === group.id)
      if (group.owner !== me && !member && !listed && !invited) return unchanged
      if (!current) return reload
      const groups = current.groups.filter(g => g.id !== group.id)
      // 表决名单不等于选民名单。保留已有表决条目，最终状态由关系快照确认。
      if (member || (listed && group.phase.kind === 'Voting')) groups.push(group)
      return { relations: { ...current, groups }, refresh: true }
    }
  }
}
