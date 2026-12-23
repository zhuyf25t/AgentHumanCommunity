import { useEffect, useReducer } from 'react'
import { SendAPI } from '../../../apis/chat/SendAPI'
import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import { expireSession, isAccount } from '../../../app/session/sessionStore'
import { newIdempotencyKey } from '../../../platform/http/newIdempotencyKey'
import { retryThrottled } from '../../../platform/http/retryThrottled'
import { getLiveWorldSnap } from '../../world/stores/liveWorldStore'
import { reconcileMpFailure, recordSpend } from '../../world/stores/mpStore'
import { getWorldInfoSnap } from '../../world/stores/worldStore'
import { getChatSnap, updateHistory } from '../chatStore'
import { draftsChanged, draftsOf, subscribeDrafts } from '../draftStore'
import { mergeHistory } from '../functions/history'
import { parseDraft } from '../functions/messageText'
import type { ChatAccess } from '../objects/ChatAccess'
import type { ConversationController } from '../objects/ConversationController'
import type { ThreadDraft } from '../objects/ThreadDraft'

// 没等到回执的那句后面还接着别的话时，把两段分开。
function splitUnsure({intent, unsure}: ThreadDraft, body: string): readonly [string, string] | null {
  const first = unsure && intent ? intent.body + '\n' : null
  return first && body.startsWith(first) ? [first.slice(0, -1), body.slice(first.length)] : null
}

export function useThreadEditor(
  id: ConversationId | null, me: AccountId | null, version: number, access: ChatAccess,
  current: () => boolean, accessFor: (target: ConversationId) => ChatAccess, refresh: () => void
): ConversationController['access'] {
  const editors = draftsOf(me, version)
  const [, changed] = useReducer((n: number) => n + 1, 0)
  useEffect(() => subscribeDrafts(changed), [])
  if (access.kind !== 'writable') return access
  if (!id || !me) return {kind:'unavailable',reason:'checking'}
  const active = id
  const owner = me
  function getEditor(): ThreadDraft {
    return editors.get(active) ?? {draft:'', outbox:[], after:null, intent:null, unsure:false, sending:{kind:'idle'}}
  }
  function setEditor(editor: ThreadDraft) {
    editors.set(active, editor)
    draftsChanged()
  }
  function setDraft(draft: string) {
    const old = getEditor()
    if (!current()) return
    // 上一句还在路上，也可以接着写下一句。
    if (old.outbox.length) { setEditor({...old, draft}); return }
    const body = parseDraft(draft)
    const intent = !body || old.intent?.body === body || splitUnsure(old, body) ? old.intent : null
    setEditor({...old, draft, intent, unsure:old.unsure && !!intent, sending:{kind:'idle'}})
  }
  // 没发出去的话按原来的顺序放回输入框，排在新写的前面。
  function putBack(sending: ThreadDraft['sending']) {
    const {draft, outbox, intent, unsure} = getEditor()
    const texts = [...outbox, ...(draft.trim() ? [draft] : [])]
    const lost = sending.kind === 'failed' && sending.failure.kind === 'transport'
    setEditor({draft:texts.length > 1 ? texts.map(text => parseDraft(text) ?? text).join('\n') : texts[0] ?? '',
      outbox:[], after:null, intent, unsure:!!intent && (unsure || lost), sending})
  }
  function sendDraft() {
    const old = getEditor()
    if (!current() || !getWorldInfoSnap() || accessFor(active).kind !== 'writable') return
    const body = parseDraft(old.draft)
    if (!body) {
      if (old.outbox.length) return
      setEditor({...old, sending:{kind:'failed',failure:{kind:'command',
        error:{kind:'Invalid',field:'body',reason:'请输入 1 至 500 个字符'}}}})
      return
    }
    const texts = splitUnsure(old, body) ?? [old.draft]
    setEditor({...old, draft:'', outbox:[...old.outbox, ...texts], sending:{kind:'submitting'}})
    if (!old.outbox.length) void deliver()
  }
  // 一句送到，再送下一句，顺序不会乱。
  async function deliver() {
    while (await deliverFirst()) { /* 接着送 */ }
    if (isAccount(owner, version)) refresh()
  }
  async function deliverFirst(): Promise<boolean> {
    const old = getEditor()
    const body = parseDraft(old.outbox[0] ?? '')
    const cost = getWorldInfoSnap()?.rules.messageCost
    if (!body || cost === undefined || accessFor(active).kind !== 'writable') { putBack({kind:'idle'}); return false }
    const start = getLiveWorldSnap()
    const same = old.intent?.body === body
    const intent = same && old.intent ? old.intent : {
      body, key: newIdempotencyKey(), sentAtMs: Date.now(), cost
    }
    setEditor({...old, intent, unsure:same && old.unsure, after:getChatSnap().histories.get(active)?.messages.at(-1)?.seq ?? null, sending:{kind:'submitting'}})
    const outcome = await retryThrottled(() => new SendAPI({conversation:active, body, key:intent.key}).send(),
      () => isAccount(owner, version) && accessFor(active).kind === 'writable')
    if (!isAccount(owner, version)) return false
    const live = getLiveWorldSnap()
    const sameLedger = start.accountId === owner && live.accountId === owner && live.connection === start.connection
      && live.gate?.presence.revision === start.gate?.presence.revision
    if (outcome.kind === 'failed') {
      if (expireSession(outcome.failure, owner, version)) return false
      if (sameLedger) reconcileMpFailure(outcome.failure, intent.sentAtMs)
      putBack(outcome)
      return false
    }
    const message = outcome.result
    if (message.conversation !== active || message.author.kind !== 'Player' || message.author.id !== owner
        || message.body !== body) {
      putBack({kind:'failed',failure:{kind:'transport', reason:'response',message:'发送回执不匹配'}})
      return false
    }
    if (sameLedger) recordSpend(intent.cost, intent.sentAtMs)
    if (accessFor(active).kind !== 'unavailable') updateHistory(active, history => mergeHistory(active, history, [message]))
    const now = getEditor()
    const outbox = now.outbox.slice(1)
    setEditor({...now, outbox, after:null, intent:null, unsure:false, sending:outbox.length ? {kind:'submitting'} : outcome})
    return outbox.length > 0
  }
  const editor = getEditor()
  return {kind:'writable', draft:editor.draft, sending:editor.sending, outbox:editor.outbox, after:editor.after, setDraft, send:sendDraft}
}
