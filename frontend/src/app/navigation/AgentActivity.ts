import { type ConversationId } from '../../apis/chat/objects/ConversationId'
import { type Message } from '../../apis/chat/objects/messages/Message'
import { type AccountId } from '../../apis/identity/objects/AccountId'
import { type Timestamp } from '../../apis/system/objects/Timestamp'

export type AgentActivity = {
  conversation: ConversationId
  body: Message["body"]
  sentAt: Timestamp
  target:
    | { kind: "Direct"; peer?: AccountId }
    | { kind: "InCircle"; name?: string }
    | { kind: "InGroup"; name?: string }
}
