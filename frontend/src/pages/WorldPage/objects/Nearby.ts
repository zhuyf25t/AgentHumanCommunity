import { type AccountId } from '@/objects/identity/AccountId'
import { type AvatarView } from '@/objects/world/AvatarView'

export type Nearby = {
  accountId: AccountId
  distance: number
  controller: AvatarView['controller']
}
