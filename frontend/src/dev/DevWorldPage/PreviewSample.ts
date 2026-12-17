import { type OwnerAsk } from '../../apis/agent/objects/owner/OwnerAsk'
import { type ConversationId } from '../../apis/chat/objects/ConversationId'
import { type Message } from '../../apis/chat/objects/messages/Message'
import { type AccountId } from '../../apis/identity/objects/AccountId'
import { type PlayerCard } from '../../apis/profile/objects/PlayerCard'
import { type Relations } from '../../apis/social/objects/apiTypes/Relations'
import { type AvatarView } from '../../apis/world/objects/avatars/AvatarView'

export type PreviewSample = {
  self: AvatarView
  others: ReadonlyMap<AccountId, AvatarView>
  cards: ReadonlyMap<AccountId, PlayerCard>
  relations: Relations
  messages: ReadonlyMap<ConversationId, readonly Message[]>
  asks: readonly OwnerAsk[]
}
