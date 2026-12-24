import { type AccountId } from '@/objects/identity/AccountId'
import { type SkinId } from '@/objects/profile/SkinId'
import { type Tile } from '@/objects/world/Tile'
import { type AvatarView } from '@/objects/world/AvatarView'
import { type Facing } from '@/objects/world/Facing'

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
