import { type AccountId } from '../../../apis/identity/objects/AccountId'
import { type AvatarView } from '../../../apis/world/objects/avatars/AvatarView'

export type Nearby = {
  accountId: AccountId
  distance: number
  controller: AvatarView['controller']
}
