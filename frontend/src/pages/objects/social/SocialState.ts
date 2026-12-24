import { type InboxEntry } from '@/objects/chat/apiTypes/InboxEntry'
import { type Relations } from '@/objects/social/apiTypes/Relations'
import { type Resource } from '@/system/async/Resource'

export type SocialState = {
  relations: Resource<Relations>
  inbox: Resource<readonly InboxEntry[]>
  revision: number
}
