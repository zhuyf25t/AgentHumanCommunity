import { type MessageSeq } from '@/objects/chat/MessageSeq'
import { type Message } from '@/objects/chat/Message'

export type ThreadHistory = {
  messages: readonly Message[]
  clearedTo: MessageSeq
  reachedStart: boolean
  reportedTo: MessageSeq
}
