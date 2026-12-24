import { type ConversationId } from '@/objects/chat/ConversationId'
import { type ThreadHistory } from './ThreadHistory'

export type ChatState = {
  expanded: boolean
  histories: ReadonlyMap<ConversationId, ThreadHistory>
} & (
  | { view: 'list' | 'contacts'; open: ConversationId | null; global: boolean }
  | { view: 'requests'; open: null; global: boolean }
)
