import { useCallback, useLayoutEffect, useRef } from 'react'
import type { ConversationId } from '../../apis/chat/objects/ConversationId'
import type { MessageSeq } from '../../apis/chat/objects/MessageSeq'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { Event } from '../../apis/realtime/objects/Event'
import { addAsk, removeAsk } from '../../features/agent/askStore'
import { applySocialRelay } from '../../features/social/socialStore'
import { getSessionVersion, isAccount, onSessionChange } from './sessionStore'

export function useRelaySync(
  accountId: AccountId | null,
  refresh: { social: () => void; nearby?: () => void },
  feedback?: (event: Event) => void
): (event: Event) => void {
  const version = getSessionVersion()
  const callbacks = useRef({ refresh, feedback })
  const receiver = useRef<((event: Event) => void) | null>(null)
  useLayoutEffect(() => { callbacks.current = { refresh, feedback } })
  useLayoutEffect(() => {
    if (!accountId) return
    let social = false
    let nearby = false
    let timer: number | undefined
    const lastBubble = new Map<ConversationId, MessageSeq>()
    const valid = () => isAccount(accountId, version)
    const stop = () => {
      window.clearTimeout(timer)
      receiver.current = null
    }
    const unsubscribe = onSessionChange(() => { if (!valid()) stop() })
    receiver.current = event => {
      if (!valid()) return
      switch (event.kind) {
        case 'AskPosted': return addAsk(event.ask)
        case 'AskClosed': return removeAsk(event.id)
        case 'World':
          if (event.event.kind === 'Repelled') callbacks.current.feedback?.(event)
          return
        case 'Chat':
        case 'Social': {
          const need = applySocialRelay(accountId, event)
          if (!valid()) return
          if (event.kind === 'Chat' && event.event.message.author.kind === 'Player' && callbacks.current.feedback) {
            const { conversation, seq } = event.event.message
            if (seq > (lastBubble.get(conversation) ?? 0)) {
              lastBubble.set(conversation, seq)
              callbacks.current.feedback(event)
            }
          }
          social ||= need.social
          nearby ||= need.nearby && !!callbacks.current.refresh.nearby
          if ((!social && !nearby) || timer !== undefined) return
          timer = window.setTimeout(() => {
            timer = undefined
            const requested = { social, nearby }
            social = nearby = false
            if (requested.social && valid()) callbacks.current.refresh.social()
            if (requested.nearby && valid()) callbacks.current.refresh.nearby?.()
          }, 100)
          return
        }
      }
      const exhausted: never = event
      return exhausted
    }
    return () => { unsubscribe(); stop() }
  }, [accountId, version])
  return useCallback((event: Event) => {
    if (accountId && isAccount(accountId, version)) receiver.current?.(event)
  }, [accountId, version])
}
