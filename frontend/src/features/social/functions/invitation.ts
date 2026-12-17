import type { Invitation } from '../../../apis/social/objects/invitations/Invitation'
import type { Circle } from '../../../apis/social/objects/circles/Circle'
import type { Group } from '../../../apis/social/objects/groups/Group'

function target(invite: Invitation) {
  const subject = invite.subject
  switch (subject.kind) {
    case 'Acquaint':
    case 'Promote': return null
    case 'ToCircle': return subject.circle
    case 'ToGroup': return subject.group
  }
}

export function sameInvitationTarget(a: Invitation, b: Invitation): boolean {
  return a.from === b.from && a.to === b.to && a.subject.kind === b.subject.kind &&
    target(a) === target(b)
}

export function invitationKey(invite: Invitation): string {
  return JSON.stringify([invite.from, invite.to, invite.subject.kind, target(invite), invite.expiresAt ?? null])
}

export function inviteExpiryMs(invite: Invitation): number {
  return invite.expiresAt === undefined ? Infinity : Date.parse(invite.expiresAt)
}

export function pendingInvites(items: readonly Invitation[], nowMs: number): readonly Invitation[] {
  return items.filter(invite => inviteExpiryMs(invite) > nowMs)
}

export function invitationText(invite: Invitation, circles: readonly Circle[], groups: readonly Group[]): string {
  const { subject } = invite
  switch (subject.kind) {
    case 'Acquaint': return '想和你搭话，成为临时好友'
    case 'Promote': return '想和你成为永久好友'
    case 'ToCircle': {
      const circle = circles.find(item => item.id === subject.circle)
      return '邀请你加入圈' + (circle ? '「' + circle.name + '」' : '')
    }
    case 'ToGroup': {
      const group = groups.find(item => item.id === subject.group)
      const name = group ? '「' + group.name + '」' : ''
      return group?.phase.kind === 'Voting' || invite.expiresAt !== undefined
        ? '邀请你投票决定是否成立永久群' + name
        : '邀请你加入永久群' + name
    }
  }
}
