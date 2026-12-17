import { type InboxEntry } from '../../apis/chat/objects/apiTypes/InboxEntry'
import { type Relations } from '../../apis/social/objects/apiTypes/Relations'
import { type Resource } from '../../platform/async/Resource'

export type SocialState = {
  relations: Resource<Relations>
  inbox: Resource<readonly InboxEntry[]>
  revision: number
}
