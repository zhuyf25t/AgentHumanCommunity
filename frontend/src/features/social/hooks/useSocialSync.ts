import { useCallback, useRef } from 'react'
import { GetInboxAPI } from '../../../apis/chat/GetInboxAPI'
import type { InboxEntry } from '../../../apis/chat/objects/apiTypes/InboxEntry'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { Relations } from '../../../apis/social/objects/apiTypes/Relations'
import { GetRelationsAPI } from '../../../apis/social/requests/GetRelationsAPI'
import { expireSession, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import { useVisiblePoll } from '../../../platform/browser/useVisiblePoll'
import type { Outcome } from '../../../platform/http/Outcome'
import { forgetThread, getChatSnap } from '../../chat/chatStore'
import { getSocialSnap, updateSocial } from '../socialStore'

function forgetInaccessible(me: AccountId, relations: Relations, inbox: readonly InboxEntry[]) {
  const active = new Set(inbox.map(entry => entry.conversation))
  for (const friend of relations.friends) {
    if (!relations.blocked.includes(friend.other)) active.add(friend.conversation)
    else active.delete(friend.conversation)
  }
  for (const circle of relations.circles) {
    if (circle.members.includes(me)) active.add(circle.conversation)
  }
  for (const group of relations.groups) {
    // 表决期保留查看进度的入口。能否读历史由 chatAccess 另行判断。
    const voting = group.phase.kind === 'Voting' && relations.incoming.some(
      invite => invite.subject.kind === 'ToGroup' && invite.subject.group === group.id
    )
    if (group.members.includes(me) || voting) active.add(group.conversation)
    else active.delete(group.conversation)
  }
  const { open, histories } = getChatSnap()
  const cached = new Set(histories.keys())
  if (open) cached.add(open)
  for (const id of cached) if (!active.has(id)) forgetThread(id)
}

// 限流只是让我们慢一点，手里核实过的关系和收件箱仍然有效，不能因此把正在聊的会话收走。
function throttled(result: Outcome<unknown>): boolean {
  return result.kind === 'failed' && result.failure.kind === 'command' && result.failure.error.kind === 'RateLimited'
}

export function useSocialSync(accountId: AccountId | null): () => void {
  const version = getSessionVersion()
  const wake = useRef<(() => void) | null>(null)
  const poll = useCallback(async (current: () => boolean): Promise<boolean | 'transport'> => {
    if (!accountId || !isAccount(accountId, version)) return false
    const { revision } = getSocialSnap()
    const live = () => current() && isAccount(accountId, version)
    const writable = () => live() && revision === getSocialSnap().revision
    updateSocial(state => ({
      ...state,
      relations: state.relations.kind === 'idle' || state.relations.kind === 'failed'
        ? { kind: 'loading' } : state.relations,
      inbox: state.inbox.kind === 'idle' || state.inbox.kind === 'failed' ? { kind: 'loading' } : state.inbox
    }))
    // 各自完成即可展示，不用等另一个资源；仅在两份结果属于同轮时才清除会话。
    const [contacts, messages] = await Promise.all([
      new GetRelationsAPI().send().then(result => {
        if (writable()) {
          if (result.kind === 'failed' && expireSession(result.failure, accountId, version)) return result
          updateSocial(state => ({
            ...state, relations: result.kind === 'succeeded' ? { kind: 'ready', data: result.result }
              : throttled(result) && state.relations.kind === 'ready' ? state.relations : result
          }))
        }
        return result
      }),
      new GetInboxAPI().send().then(result => {
        if (writable()) {
          if (result.kind === 'failed' && expireSession(result.failure, accountId, version)) return result
          updateSocial(state => ({
            ...state, inbox: result.kind === 'failed'
              ? throttled(result) && (state.inbox.kind === 'ready' || state.inbox.kind === 'empty') ? state.inbox : result :
              result.result.length ? { kind: 'ready', data: result.result } : { kind: 'empty' }
          }))
        }
        return result
      })
    ])
    if (!live()) return false
    if (!writable()) {
      wake.current?.()
      return true
    }
    if (contacts.kind === 'succeeded' && messages.kind === 'succeeded') {
      forgetInaccessible(accountId, contacts.result, messages.result)
    }
    // 限流也按断线的节奏尽快再问，不等下一个半分钟。
    return [contacts, messages].some(r => throttled(r) || r.kind === 'failed' && r.failure.kind === 'transport')
      ? 'transport' : true
  }, [accountId, version])
  const refresh = useVisiblePoll(accountId, 30_000, poll)
  wake.current = refresh
  return useCallback(() => {
    if (!accountId || !isAccount(accountId, version)) return
    updateSocial(state => ({ ...state, revision: state.revision + 1 }))
    refresh()
  }, [accountId, version, refresh])
}
