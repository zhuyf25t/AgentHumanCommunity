import { type ConversationId } from '../../../apis/chat/objects/ConversationId'
import { type ThreadHistory } from './ThreadHistory'

export type ChatState = {
  expanded: boolean
  histories: ReadonlyMap<ConversationId, ThreadHistory>
} & (
  | { view: 'list' | 'contacts'; open: ConversationId | null; global: boolean }
  | { view: 'requests'; open: null; global: boolean }
)
