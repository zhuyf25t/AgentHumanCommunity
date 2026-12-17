import type { InboxEntry } from '../../apis/chat/objects/apiTypes/InboxEntry'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { Relations } from '../../apis/social/objects/apiTypes/Relations'
import type { Timestamp } from '../../apis/system/objects/Timestamp'
import type { AgentActivity } from './AgentActivity'

export function latestAgentActivity(
  inbox: readonly InboxEntry[], relations: Relations | null, me: AccountId
): AgentActivity | null {
  let best: InboxEntry | undefined
  for (const entry of inbox) {
    const last = entry.last
    if (!last || last.author.kind !== 'Player' || last.author.id !== me || last.author.via !== 'Agent') continue
    if (!best?.last || Date.parse(last.sentAt) > Date.parse(best.last.sentAt)) best = entry
  }
  if (!best?.last) return null
  const { conversation, channel, last } = best
  const activity = { conversation, body: last.body, sentAt: last.sentAt }
  const kind = channel.kind
  switch (kind) {
    case 'Direct': {
      const peer = relations?.friends.find(friend => friend.conversation === conversation)?.other
      return { ...activity, target: peer ? { kind, peer } : { kind } }
    }
    case 'InCircle': {
      const name = relations?.circles.find(circle => circle.id === channel.circle)?.name
      return { ...activity, target: name ? { kind, name } : { kind } }
    }
    case 'InGroup': {
      const name = relations?.groups.find(group => group.id === channel.group)?.name
      return { ...activity, target: name ? { kind, name } : { kind } }
    }
  }
  const exhaustive: never = kind
  return exhaustive
}

export function agoLabel(sentAt: Timestamp, nowMs: number): string | null {
  if (!Number.isFinite(nowMs)) return null
  const ms = Math.max(0, nowMs - Date.parse(sentAt))
  if (ms < 60_000) return '刚刚'
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + ' 分钟前'
  if (ms < 86_400_000) return Math.floor(ms / 3_600_000) + ' 小时前'
  return null
}
