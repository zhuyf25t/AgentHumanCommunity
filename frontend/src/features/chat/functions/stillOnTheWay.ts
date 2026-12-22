import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import { parseDraft } from './messageText'

/** 还没出现在记录里的话。实时消息常比回执先到，那时第一句已经在记录里，不再另画一份。 */
export function stillOnTheWay(
  outbox: readonly string[], after: MessageSeq | null, messages: readonly Message[], me: AccountId
): readonly string[] {
  const body = parseDraft(outbox[0] ?? '')
  const arrived = messages.some(({ seq, author, body: said }) => (after === null || seq > after) &&
    author.kind === 'Player' && author.id === me && author.via === 'Human' && said === body)
  return arrived ? outbox.slice(1) : outbox
}
