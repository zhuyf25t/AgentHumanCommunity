import { create } from 'zustand'
import type { InboxEntry } from '../../apis/chat/objects/apiTypes/InboxEntry'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { Event } from '../../apis/realtime/objects/Event'
import type { Relations } from '../../apis/social/objects/apiTypes/Relations'
import { getSessionVersion, isAccount } from '../../app/session/sessionStore'
import { getChatSnap, updateHistory } from '../chat/chatStore'
import { mergeHistory } from '../chat/functions/history'
import { resetAcquaintAttempts } from './acquaintAttempts'
import { applyRelationEvent } from './functions/applyRelationEvent'
import type { SocialState } from './SocialState'

function initial(): SocialState {
  return { relations: { kind: 'idle' }, inbox: { kind: 'idle' }, revision: 0 }
}

const store = create<SocialState>(initial)
const emptyInbox: readonly InboxEntry[] = []

export function useSocial(): {
  relations: Relations | null
  inbox: readonly InboxEntry[]
  relationState: SocialState['relations']
  inboxState: SocialState['inbox']
} {
  const { relations, inbox } = store()
  return {
    relations: relations.kind === 'ready' ? relations.data : null,
    inbox: inbox.kind === 'ready' ? inbox.data : emptyInbox,
    relationState: relations,
    inboxState: inbox
  }
}

export function getSocialSnap(): SocialState {
  return store.getState()
}

export function updateSocial(change: (state: SocialState) => SocialState): void {
  store.setState(change, true)
}

export function resetSocial(): void {
  resetAcquaintAttempts()
  store.setState(initial(), true)
}

export function applySocialRelay(accountId: AccountId, event: Event): { social: boolean; nearby: boolean } {
  const version = getSessionVersion()
  const ignore = { social: false, nearby: false }
  if (!isAccount(accountId, version)) return ignore
  if (event.kind === 'Social') {
    const { relations } = getSocialSnap()
    const change = applyRelationEvent(relations.kind === 'ready' ? relations.data : null, accountId, event.event)
    if (change.refresh) {
      updateSocial(state => ({
        ...state, revision: state.revision + 1,
        // 事件不说明是否发生了屏蔽，关系核实前暂停使用旧的私聊权限。
        relations: event.event.kind === 'FriendshipChanged' ? { kind: 'loading' }
          : change.relations ? { kind: 'ready', data: change.relations } : state.relations
      }))
    }
    // 成员可能在异地。附近圈只能由当前位置重新查询。
    return { social: change.refresh, nearby: event.event.kind === 'CircleChanged' }
  }
  if (event.kind !== 'Chat') return ignore
  const message = event.event.message
  const id = message.conversation
  const history = getChatSnap().histories.get(id)
  if (history && history.clearedTo >= message.seq) return ignore
  const known = history?.messages.some(m => m.seq === message.seq)
  if (history && !known) updateHistory(id, old => mergeHistory(id, old, [message]))
  if (!isAccount(accountId, version)) return ignore
  const { inbox } = getSocialSnap()
  const preview = inbox.kind === 'ready' ? inbox.data.find(entry => entry.conversation === id) : undefined
  if (preview?.last && preview.last.seq >= message.seq) return ignore

  // 即使序号连续，未读数也由服务端返回，不推演本地阅读游标。
  updateSocial(state => {
    const current = state.inbox
    return {
      ...state, revision: state.revision + 1,
      inbox: preview && current.kind === 'ready'
        ? { kind: 'ready', data: current.data.map(row => row === preview ? { ...row, last: message } : row) }
        : current
    }
  })
  return { social: true, nearby: false }
}
