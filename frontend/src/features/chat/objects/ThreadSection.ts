import { type InboxEntry } from '../../../apis/chat/objects/apiTypes/InboxEntry'

export type ThreadSection = {
  kind: 'mention' | 'nearby' | 'unread' | 'recent' | 'older'
  entries: readonly InboxEntry[]
}
