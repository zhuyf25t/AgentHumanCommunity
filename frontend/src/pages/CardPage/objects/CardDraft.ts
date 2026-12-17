import { type CampusIdentity } from '../../../apis/profile/objects/fields/CampusIdentity'
import { type SkinId } from '../../../apis/profile/objects/skins/SkinId'

export type CardDraft = {
  displayName: string
  skinId: SkinId
  bio: string
  tags: string
  college: string
  campusIdentity: CampusIdentity | ""
  about: string
}
