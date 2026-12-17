import { useRef, useState } from 'react'
import { ClearHistoryAPI } from '../../../apis/chat/ClearHistoryAPI'
import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import type { MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import { ClearRequestSchema } from '../../../apis/chat/objects/apiTypes/ClearRequest'
import type { ClearResult } from '../../../apis/chat/objects/apiTypes/ClearResult'
import { expireSession, getSessionSnap, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import type { CommandState } from '../../../platform/async/CommandState'
import { getSocialSnap, updateSocial } from '../../social/socialStore'
import { closeThread, getChatSnap, updateHistory } from '../chatStore'
import { afterClear, clearPoint, emptyHistory } from '../functions/history'

export function useClearHistory(id: ConversationId, refresh: () => void): {
  command: CommandState<ClearResult>
  clear: () => Promise<void>
} {
  const [command, setCommand] = useState<CommandState<ClearResult>>({ kind: 'idle' })
  const busy = useRef(false)
  const pending = useRef<MessageSeq | null>(null)
  const version = getSessionVersion()
  async function clear() {
    const session = getSessionSnap()
    if (busy.current || session.kind !== 'signedIn' || version !== getSessionVersion()) return
    const owner = session.actor.account.id
    const {inbox, relations} = getSocialSnap()
    const preview = inbox.kind === 'ready' ? inbox.data.find(e => e.conversation === id) : undefined
    const circle = relations.kind === 'ready' ? relations.data.circles.find(c => c.conversation === id) : undefined
    const gone = circle ? circle.phase.kind === 'Dissolved' : preview?.channel.kind === 'InCircle'
    const current = getChatSnap().histories.get(id) ?? emptyHistory()
    const upTo = pending.current ?? clearPoint(current, preview)
    pending.current = upTo
    busy.current = true
    setCommand({ kind: 'submitting' })
    try {
      const response = await new ClearHistoryAPI(ClearRequestSchema.parse({conversation: id, upTo})).send()
      if (!isAccount(owner, version)) return
      if (response.kind === 'failed') {
        if (response.failure.kind === 'command') pending.current = null
        if (!expireSession(response.failure, owner, version)) setCommand(response)
        return
      }
      const result = response.result
      if (result.conversation !== id) {
        setCommand({kind:'failed', failure: { kind:'transport', reason:'response', message:'清空回执与本会话不符' }})
        return
      }
      pending.current = null
      updateHistory(id, history => afterClear(history, result.clearedTo))
      updateSocial(state => {
        const next = { ...state, revision: state.revision + 1 }
        if (state.inbox.kind !== 'ready') return next
        const data = state.inbox.data.filter(e => e.conversation !== id || (e.last && e.last.seq > result.clearedTo))
        return { ...next, inbox: data.length ? {kind:'ready', data} : {kind:'empty'} }
      })
      const latest = getSocialSnap().inbox
      if (gone && !getChatSnap().histories.get(id)?.messages.length &&
          !(latest.kind === 'ready' && latest.data.some(e => e.conversation === id))) closeThread(id)
      setCommand(response)
      refresh()
    } finally {
      busy.current = false
    }
  }
  return { command, clear }
}
