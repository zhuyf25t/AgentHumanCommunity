import { type AccountId } from '../../../../../apis/identity/objects/AccountId'
import { type SkinId } from '../../../../../apis/profile/objects/skins/SkinId'
import { type Tile } from '../../../../../apis/world/objects/Tile'
import { type AvatarView } from '../../../../../apis/world/objects/avatars/AvatarView'
import { type Facing } from '../../../../../apis/world/objects/movement/Facing'

export type AvatarLook = Readonly<{
  accountId: AccountId
  tile: Tile
  facing: Facing
  controller: AvatarView["controller"]
  skinId: SkinId | null
  name: string
  hpRatio: number | null
  faded: boolean
}>
