import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Relations } from '../../../../apis/social/objects/apiTypes/Relations'
import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import { inviteExpiryMs } from '../../../../features/social/functions/invitation'
import type { CommandState } from '../../../../platform/async/CommandState'

export function contactStatus(
  id: AccountId, relations: Relations | null, attempt: CommandState<Invitation>, now: number
) {
  const friend = relations?.friends.find(f => f.other === id &&
    (f.tier.kind === 'Permanent' || Date.parse(f.tier.expiresAt) > now))
  const blocked = !!relations?.blocked.includes(id)
  const pending = (attempt.kind === 'succeeded' && inviteExpiryMs(attempt.result) > now) ||
    !!relations?.outgoing.some(i => i.to === id && i.subject.kind === 'Acquaint' && inviteExpiryMs(i) > now)
  // TA 先来搭话时，再搭一次会被服务端拒绝，应当直接答应。
  const asked = friend || blocked ? undefined : relations?.incoming.find(i =>
    i.from === id && i.subject.kind === 'Acquaint' && inviteExpiryMs(i) > now)
  return { friend, blocked, pending, asked }
}
