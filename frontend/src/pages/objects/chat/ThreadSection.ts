import { type InboxEntry } from '@/objects/chat/apiTypes/InboxEntry'

export type ThreadSection = {
  kind: 'mention' | 'nearby' | 'unread' | 'recent' | 'older'
  entries: readonly InboxEntry[]
}
