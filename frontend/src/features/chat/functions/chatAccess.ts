import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import type { InboxEntry } from '../../../apis/chat/objects/apiTypes/InboxEntry'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { Relations } from '../../../apis/social/objects/apiTypes/Relations'
import type { Circle } from '../../../apis/social/objects/circles/Circle'
import type { Timestamp } from '../../../apis/system/objects/Timestamp'
import type { GameRules } from '../../../apis/world/objects/GameRules'
import type { Tile } from '../../../apis/world/objects/Tile'
import { insideCircle } from '../../social/functions/circlePhase'
import type { ChatAccess } from '../objects/ChatAccess'

export function chatAccess(
  me: AccountId, id: ConversationId, relations: Relations | null,
  preview: InboxEntry | undefined, here: Tile | null,
  nearby: readonly Circle[], rules: GameRules | null,
  agentAway: boolean, cooldownUntil: Timestamp | undefined, nowMs: number
): ChatAccess {
  if (!relations || !rules) return { kind: 'unavailable', reason: 'checking' }
  const denied: ChatAccess = { kind: 'unavailable', reason: 'denied' }
  const send: ChatAccess = cooldownUntil && Date.parse(cooldownUntil) > nowMs
    ? { kind: 'readOnly', reason: 'cooldown' } : { kind: 'writable' }
  const previewKind = preview?.conversation === id ? preview.channel.kind : undefined
  const friend = relations.friends.find(f => f.conversation === id)
  if (friend) {
    if (relations.blocked.includes(friend.other)) return denied
    if (friend.tier.kind === 'Permanent' || Date.parse(friend.tier.expiresAt) > nowMs) return send
    return previewKind === 'Direct' ? { kind: 'readOnly', reason: 'expiredFriend' } : denied
  }
  const group = relations.groups.find(g => g.conversation === id)
  if (group) {
    if (group.phase.kind === 'Voting') return { kind: 'unavailable', reason: 'voting' }
    if (!group.members.includes(me)) return denied
    return group.phase.kind === 'Dissolved' ? { kind: 'readOnly', reason: 'groupGone' } : send
  }
  const circle = relations.circles.find(c => c.conversation === id)
  if (circle) {
    if (!circle.members.includes(me)) return denied
    if (circle.phase.kind === 'Dissolved') return { kind: 'readOnly', reason: 'circleGone' }
    if (agentAway) return { kind: 'readOnly', reason: 'agentAway' }
    const local = nearby.find(c => c.id === circle.id && c.scene === circle.scene && c.conversation === id)
    if (!local || local.phase.kind === 'Dissolved' || !here || !insideCircle(here, local, rules.circleRadius))
      return { kind: 'readOnly', reason: 'outOfCircle' }
    return send
  }
  // 过期私聊和消散圈只剩服务端确认可读的预览。
  if (previewKind === 'InCircle') return { kind: 'readOnly', reason: 'circleGone' }
  if (previewKind === 'Direct') {
    const author = preview?.last?.author
    if (author?.kind === 'Player' && relations.blocked.includes(author.id)) return denied
    return { kind: 'readOnly', reason: 'expiredFriend' }
  }
  return denied
}
