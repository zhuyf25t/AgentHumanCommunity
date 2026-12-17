import { type MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import { type Message } from '../../../apis/chat/objects/messages/Message'

export type ThreadHistory = {
  messages: readonly Message[]
  clearedTo: MessageSeq
  reachedStart: boolean
  reportedTo: MessageSeq
}
