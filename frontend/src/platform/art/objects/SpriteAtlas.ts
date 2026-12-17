import { type SkinId } from '../../../apis/profile/objects/skins/SkinId'
import { type ReleaseId } from '../../../apis/system/objects/ReleaseId'

export type SpriteAtlas = Readonly<{
  release: ReleaseId
  image: HTMLImageElement
  defaultSkinId: SkinId
  rows: ReadonlyMap<SkinId, Readonly<{
    row: number
    name: string
    series: string
  }>>
}>
