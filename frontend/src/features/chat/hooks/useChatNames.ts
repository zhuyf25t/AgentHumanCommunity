import type { AccountId } from '../../../apis/identity/objects/AccountId'
import type { InboxEntry } from '../../../apis/chat/objects/apiTypes/InboxEntry'
import type { ThreadHistory } from '../objects/ThreadHistory'
import { useSession } from '../../../app/session/sessionStore'
import { useCards } from '../../profile/stores/cardStore'
import { usePlayerNames } from '../../profile/usePlayerNames'
import { systemText } from '../functions/messageText'

export function peerFrom(me: AccountId, preview: InboxEntry | undefined, history: ThreadHistory | undefined): AccountId | null {
  if (preview?.channel.kind !== 'Direct') return null
  const last = preview.last?.author
  if (last?.kind === 'Player' && last.id !== me) return last.id
  const other = history?.messages.find(m => m.author.kind === 'Player' && m.author.id !== me)?.author
  return other?.kind === 'Player' ? other.id : null
}

export function useChatNames(ids: readonly AccountId[]) {
  usePlayerNames([...new Set(ids)])
  const cards = useCards()
  const session = useSession()
  function cardOf(id: AccountId) {
    const entry = cards.get(id)
    return entry?.kind === 'known' ? entry.card : null
  }
  function nameOf(id: AccountId) {
    return cardOf(id)?.face.displayName ?? (cards.get(id)?.kind === 'loading' ? '…' : id.slice(0, 8))
  }
  function systemOf(body: string) {
    return systemText(body, handle => {
      if (session.kind === 'signedIn' && session.actor.account.handle === handle) return '你'
      for (const entry of cards.values()) {
        if (entry.kind === 'known' && entry.card.handle === handle) return entry.card.face.displayName
      }
      return null
    })
  }
  return {nameOf, cardOf, systemOf}
}
