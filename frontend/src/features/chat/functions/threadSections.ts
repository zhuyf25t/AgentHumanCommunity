import type { InboxEntry } from '../../../apis/chat/objects/apiTypes/InboxEntry'
import type { Circle } from '../../../apis/social/objects/circles/Circle'
import type { ThreadSection } from '../objects/ThreadSection'

export function threadSections(
  inbox: readonly InboxEntry[], nearby: readonly Circle[],
  handle: string, nowMs: number
): readonly ThreadSection[] {
  const buckets: Record<ThreadSection['kind'], InboxEntry[]> = {
    mention: [], nearby: [], unread: [], recent: [], older: []
  }
  const seen = new Set<string>()
  const local = new Set(nearby.map(c => c.conversation))
  for (const entry of inbox) {
    if (seen.has(entry.conversation)) continue
    seen.add(entry.conversation)
    if (mentionsMe(entry, handle)) buckets.mention.push(entry)
    else if (entry.channel.kind === 'InCircle' && local.has(entry.conversation)) buckets.nearby.push(entry)
    else if (entry.unread) buckets.unread.push(entry)
    else if (entry.last && nowMs - Date.parse(entry.last.sentAt) < 86_400_000) buckets.recent.push(entry)
    else buckets.older.push(entry)
  }
  const order: ThreadSection['kind'][] = ['mention', 'nearby', 'unread', 'recent', 'older']
  return order.filter(kind => buckets[kind].length).map(kind => ({ kind, entries: buckets[kind] }))
}

export function mentionsMe(entry: InboxEntry, handle: string): boolean {
  if (!entry.unread || !entry.last || entry.channel.kind === 'Direct' || !handle) return false
  return Array.from(entry.last.body.matchAll(/@([a-z0-9_]+)/gi)).some(match => match[1] === handle)
}
