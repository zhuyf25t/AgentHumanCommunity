import { decode, trimText } from './validation.mjs'
/** @import { BodyMode, BodyInput, ConversationId, AccountId, Relations } from './generated/contracts.js' */

/** @param {string} text */
export function handle(text) {
  return decode('Handle', trimText(text).replace(/^@/,'').toLowerCase())
}

/** @param {unknown} value */
export const roomTarget = value => decode('RoomTarget',value)
/** @param {unknown} value */
export const inviteTarget = value => decode('ModelInviteTarget',value)

/** @param {BodyInput} input @return {BodyMode} */
export function bodyMode(input) {
  const body = decode('BodyInput',input)
  switch (body.mode) {
    case 'idle': return { kind:'Idle' }
    case 'wander': return { kind:'Wander' }
    case 'crowd': return { kind:'SeekCrowd' }
    case 'goto': return { kind:'GoTo', target:body.target }
    case 'stay': return { kind:'Stay', circle:body.circle }
    case 'follow': return { kind:'Follow', handle:body.handle }
  }
}

/** @param {ConversationId} conversation @param {AccountId} me @param {Relations} relations
 * @returns {'permanentDm'|'temporaryDm'|'activeGroup'|'circle'|'unknown'}
 */
export function audience(conversation, me, relations) {
  const friends = relations.friends.filter(f => f.conversation === conversation)
  const groups = relations.groups.filter(g => g.conversation === conversation)
  const circles = relations.circles.filter(c => c.conversation === conversation)
  if (friends.length + groups.length + circles.length !== 1) return 'unknown'
  const friend = friends[0]
  if (friend && !relations.blocked.includes(friend.other))
    return friend.tier.kind === 'Permanent' ? 'permanentDm' : 'temporaryDm'
  const group = groups[0]
  if (group?.phase.kind === 'Active' && group.members.includes(me)) return 'activeGroup'
  return circles[0]?.members.includes(me) ? 'circle' : 'unknown'
}
