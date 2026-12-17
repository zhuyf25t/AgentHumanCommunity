import { GetHistoryAPI } from '../../../apis/chat/GetHistoryAPI'
import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import { MessageSeqSchema, type MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { Outcome } from '../../../platform/http/Outcome'
import { getChatSnap, updateHistory } from '../chatStore'
import { afterClear, emptyHistory, hasGap, mergeHistory } from './history'

const limit = 50

// 从最近页往前补，直到连接上缓存中连续的那段。完成前不发布半页或跳号的已读目标。
export async function fetchPage(
  id: ConversationId, before: MessageSeq | undefined, current: () => boolean
): Promise<Outcome<void> | null> {
  const known = getChatSnap().histories.get(id) ?? emptyHistory()
  let connected: MessageSeq | undefined = known.reachedStart ? known.clearedTo : undefined
  for (const m of known.messages) {
    if (connected !== undefined && m.seq !== connected + 1) break
    connected = m.seq
  }
  const pages: Message[] = []
  let cursor = before
  let reachedStart = false
  while (current()) {
    const bounds = cursor === undefined ? {} : { before: cursor }
    const outcome = await new GetHistoryAPI({conversation:id, ...bounds, limit}).send()
    if (!current()) return null
    if (outcome.kind === 'failed') return outcome
    const items = outcome.result
    if (items.length > limit || items.some((message, index) => {
      const prior = index === 0 ? cursor : items[index - 1]?.seq
      return message.conversation !== id || (prior !== undefined && message.seq >= prior)
        || (index > 0 && prior !== undefined && message.seq + 1 !== prior)
    })) return {kind:'failed', failure:{kind:'transport', reason:'response', message:'历史页顺序或会话有误'}}
    pages.push(...items)
    const first = items.at(-1)?.seq
    reachedStart = items.length < limit || !first || first <= known.clearedTo + 1
    if (!first || reachedStart || before !== undefined || connected === undefined || first <= connected + 1) break
    cursor = first
  }
  if (!current()) return null
  updateHistory(id, old => {
    // 空页/短页能够确认服务端的个人可见起点；只剔除请求发起前已存在的旧段。
    const first = pages.at(-1)
    const floor = first ? MessageSeqSchema.parse(first.seq - 1)
      : before !== undefined ? MessageSeqSchema.parse(before - 1) : known.messages.at(-1)?.seq
    const base = reachedStart && floor !== undefined && floor > old.clearedTo ? afterClear(old, floor) : old
    const next = mergeHistory(id, base, pages)
    return { ...next, reachedStart: (reachedStart || next.reachedStart) && !hasGap(next.messages) }
  })
  return { kind: 'succeeded', result: undefined }
}
