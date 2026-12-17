import { type CampusIdentity } from '../../../apis/profile/objects/fields/CampusIdentity'
import { type SkinId } from '../../../apis/profile/objects/skins/SkinId'

export type CardPreviewData = {
  displayName: string
  skinId: SkinId
  bio: string
  tags: readonly string[]
  college?: string
  campusIdentity?: CampusIdentity
  about?: string
}
