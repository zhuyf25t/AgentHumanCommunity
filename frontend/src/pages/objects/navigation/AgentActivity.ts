import { type ConversationId } from '@/objects/chat/ConversationId'
import { type Message } from '@/objects/chat/Message'
import { type AccountId } from '@/objects/identity/AccountId'
import { type Timestamp } from '@/objects/system/Timestamp'

export type AgentActivity = {
  conversation: ConversationId
  body: Message["body"]
  sentAt: Timestamp
  target:
    | { kind: "Direct"; peer?: AccountId }
    | { kind: "InCircle"; name?: string }
    | { kind: "InGroup"; name?: string }
}
