import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import { MessageSeqSchema, type MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import type { InboxEntry } from '../../../apis/chat/objects/apiTypes/InboxEntry'
import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { ThreadHistory } from '../objects/ThreadHistory'

const zero = MessageSeqSchema.parse(0)
export function emptyHistory(): ThreadHistory {
  return { messages: [], clearedTo: zero, reportedTo: zero, reachedStart: false }
}

// 已知区间内缺消息时，需要先回补才能推进已读。
export function hasGap(messages: readonly Message[]): boolean {
  const first = messages[0]
  const last = messages.at(-1)
  return !!first && !!last && last.seq - first.seq + 1 !== messages.length
}

// 之前已确认空历史时，首条推送也可能与原有的可见下界相隔多页。
export function needsBackfill(history: ThreadHistory): boolean {
  const first = history.messages[0]
  return hasGap(history.messages) || (history.reachedStart && !!first && first.seq > history.clearedTo + 1)
}

export function mergeHistory(id: ConversationId, old: ThreadHistory, incoming: readonly Message[]): ThreadHistory {
  const bySeq = new Map<MessageSeq, Message>()
  for (const message of [...old.messages, ...incoming]) {
    if (message.conversation === id && message.seq > old.clearedTo) bySeq.set(message.seq, message)
  }
  const messages = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq)
  const reachedStart = old.reachedStart && !hasGap(messages)
  return { ...old, messages, reachedStart }
}

export function clearPoint(history: ThreadHistory, preview: InboxEntry | undefined): MessageSeq {
  let max = history.clearedTo
  for (const {seq} of history.messages) if (seq > max) max = seq
  const last = preview?.last
  const id = history.messages[0]?.conversation ?? preview?.conversation
  if (last && last.conversation === id && preview?.conversation === id && last.seq > max) max = last.seq
  return max
}

export function afterClear(history: ThreadHistory, clearedTo: MessageSeq): ThreadHistory {
  if (clearedTo < history.clearedTo) return history
  const messages = history.messages.filter(message => message.seq > clearedTo)
  return {
    messages, clearedTo,
    reportedTo: history.reportedTo > clearedTo ? history.reportedTo : clearedTo,
    reachedStart: !hasGap(messages) && (!messages.length || messages[0]?.seq === clearedTo + 1)
  }
}

export function readTarget(history: ThreadHistory): MessageSeq | null {
  const last = history.messages.at(-1)
  return last && last.seq > history.reportedTo && last.seq > history.clearedTo && !needsBackfill(history)
    ? last.seq : null
}
