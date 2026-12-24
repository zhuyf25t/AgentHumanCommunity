import { type OwnerAsk } from '@/objects/agent/OwnerAsk'
import { type ConversationId } from '@/objects/chat/ConversationId'
import { type Message } from '@/objects/chat/Message'
import { type AccountId } from '@/objects/identity/AccountId'
import { type PlayerCard } from '@/objects/profile/PlayerCard'
import { type Relations } from '@/objects/social/apiTypes/Relations'
import { type AvatarView } from '@/objects/world/AvatarView'

export type PreviewSample = {
  self: AvatarView
  others: ReadonlyMap<AccountId, AvatarView>
  cards: ReadonlyMap<AccountId, PlayerCard>
  relations: Relations
  messages: ReadonlyMap<ConversationId, readonly Message[]>
  asks: readonly OwnerAsk[]
}
