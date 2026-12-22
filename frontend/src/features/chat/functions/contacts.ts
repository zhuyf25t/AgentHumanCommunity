import type { Friendship } from '../../../apis/social/objects/friends/Friendship'
import type { Invitation } from '../../../apis/social/objects/invitations/Invitation'
import { pendingInvites } from '../../social/functions/invitation'

export function orderedFriends(friends: readonly Friendship[], nowMs: number): readonly Friendship[] {
  const deadline = (f: Friendship) => f.tier.kind === 'Temporary' ? Date.parse(f.tier.expiresAt) : Infinity
  return friends.filter(friend => deadline(friend) > nowMs)
    .sort((a, b) => deadline(a) - deadline(b) || a.other.localeCompare(b.other))
}

/** 对方已经提出、还没过期的升级申请。 */
export function promotionFrom(friend: Friendship, incoming: readonly Invitation[], nowMs: number): Invitation | null {
  return pendingInvites(incoming, nowMs).find(i => i.from === friend.other && i.subject.kind === 'Promote') ?? null
}

export function promotionState(
  friend: Friendship, outgoing: readonly Invitation[], nowMs: number, incoming: readonly Invitation[] = []
): 'unavailable' | 'collecting' | 'ready' | 'pending' | 'asked' {
  if (friend.tier.kind !== 'Temporary' || Date.parse(friend.tier.expiresAt) <= nowMs) return 'unavailable'
  if (promotionFrom(friend, incoming, nowMs)) return 'asked'
  if (pendingInvites(outgoing, nowMs).some(i => i.to === friend.other && i.subject.kind === 'Promote')) return 'pending'
  const p = friend.progress
  return p && p.mine >= p.needed && p.theirs >= p.needed ? 'ready' : 'collecting'
}
