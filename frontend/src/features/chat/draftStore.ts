import type { ConversationId } from '../../apis/chat/objects/ConversationId'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { ThreadDraft } from './objects/ThreadDraft'

// 从校园走到社交主页会换掉整个聊天组件，写了一半的话不能跟着丢。
// 只放在内存里，刷新即清；重新登录或换账号会换一本新的。
let book = { owner: '', drafts: new Map<ConversationId, ThreadDraft>() }
let revision = 0
const listeners = new Set<() => void>()

export function draftsOf(me: AccountId | null, version: number): Map<ConversationId, ThreadDraft> {
  const owner = version + '/' + (me ?? '')
  if (book.owner !== owner) book = { owner, drafts: new Map() }
  return book.drafts
}

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 草稿每变一次就加一，供会话列表订阅。 */
export function draftRevision(): number {
  return revision
}

export function draftsChanged(): void {
  revision++
  for (const notify of listeners) notify()
}
