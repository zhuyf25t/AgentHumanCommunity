import { useMemo, useReducer } from 'react'
import { SendAPI } from '../../../apis/chat/SendAPI'
import type { ConversationId } from '../../../apis/chat/objects/ConversationId'
import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { MessageBody } from '../../../apis/chat/objects/messages/MessageBody'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { IdempotencyKey } from '../../../apis/system/objects/IdempotencyKey'
import type { Mp } from '../../../apis/world/objects/avatars/Mp'
import { expireSession, isAccount } from '../../../app/session/sessionStore'
import type { CommandState } from '../../../platform/async/CommandState'
import { newIdempotencyKey } from '../../../platform/http/newIdempotencyKey'
import { getLiveWorldSnap } from '../../world/stores/liveWorldStore'
import { reconcileMpFailure, recordSpend } from '../../world/stores/mpStore'
import { getWorldInfoSnap } from '../../world/stores/worldStore'
import { updateHistory } from '../chatStore'
import { mergeHistory } from '../functions/history'
import { parseDraft } from '../functions/messageText'
import type { ChatAccess } from '../objects/ChatAccess'
import type { ConversationController } from '../objects/ConversationController'

type Intent = {
  body: MessageBody
  key: IdempotencyKey
  sentAtMs: number
  cost: Mp
}
type Editor = { draft: string; intent: Intent | null; sending: CommandState<Message> }

// 聊得快时服务端常只要求缓一两秒。这点时间由界面等，不让人再按一次；等不起的仍照实提示。
const SHORT_WAIT_MS = 2000

export function useThreadEditor(
  id: ConversationId | null, me: AccountId | null, version: number, access: ChatAccess,
  current: () => boolean, accessFor: (target: ConversationId) => ChatAccess, refresh: () => void
): ConversationController['access'] {
  const editors = useMemo(() => new Map<ConversationId, Editor>(), [me, version])
  const [, changed] = useReducer((n: number) => n + 1, 0)
  if (access.kind !== 'writable') return access
  if (!id || !me) return {kind:'unavailable',reason:'checking'}
  const active = id
  const owner = me
  function getEditor(): Editor {
    return editors.get(active) ?? {draft:'', intent:null, sending:{kind:'idle'}}
  }
  function setEditor(editor: Editor) {
    editors.set(active, editor)
    changed()
  }
  function setDraft(draft: string) {
    const old = getEditor()
    if (!current() || old.sending.kind === 'submitting') return
    const body = parseDraft(draft)
    const intent = !body || old.intent?.body === body ? old.intent : null
    setEditor({draft, intent, sending:{kind:'idle'}})
  }
  async function sendDraft() {
    const old = getEditor()
    const cost = getWorldInfoSnap()?.rules.messageCost
    if (!current() || old.sending.kind === 'submitting' || cost === undefined || accessFor(active).kind !== 'writable') return
    const body = parseDraft(old.draft)
    if (!body) {
      setEditor({...old, sending:{kind:'failed',failure:{kind:'command',
        error:{kind:'Invalid',field:'body',reason:'请输入 1 至 500 个字符'}}}})
      return
    }
    const start = getLiveWorldSnap()
    const intent = old.intent?.body === body ? old.intent : {
      body, key: newIdempotencyKey(), sentAtMs: Date.now(), cost
    }
    setEditor({...old, intent, sending:{kind:'submitting'}})
    const post = () => new SendAPI({conversation:active, body, key:intent.key}).send()
    let outcome = await post()
    for (let tries = 0; tries < 2; tries++) {
      if (outcome.kind !== 'failed' || outcome.failure.kind !== 'command' || outcome.failure.error.kind !== 'RateLimited') break
      const wait = outcome.failure.error.retryAfterMs
      if (wait > SHORT_WAIT_MS) break
      await new Promise(resolve => setTimeout(resolve, wait + 50))
      if (!isAccount(owner, version)) return
      if (accessFor(active).kind !== 'writable') break
      outcome = await post()
    }
    if (!isAccount(owner, version)) return
    const now = getLiveWorldSnap()
    const sameLedger = start.accountId === owner && now.accountId === owner && now.connection === start.connection
      && now.gate?.presence.revision === start.gate?.presence.revision
    if (outcome.kind === 'failed') {
      if (expireSession(outcome.failure, owner, version)) return
      if (sameLedger) reconcileMpFailure(outcome.failure, intent.sentAtMs)
      setEditor({...old, intent, sending:outcome})
    } else {
      const message = outcome.result
      if (message.conversation !== active || message.author.kind !== 'Player' || message.author.id !== owner
          || message.body !== body) {
        setEditor({...old, intent, sending:{kind:'failed',failure:{kind:'transport', reason:'response',message:'发送回执不匹配'}}})
        return
      }
      if (sameLedger) recordSpend(intent.cost, intent.sentAtMs)
      if (accessFor(active).kind !== 'unavailable') updateHistory(active, history => mergeHistory(active, history, [message]))
      setEditor({draft:'', intent:null, sending:outcome})
    }
    refresh()
  }
  const editor = getEditor()
  return {kind:'writable', draft:editor.draft, sending:editor.sending, setDraft, send: () => { void sendDraft() }}
}
