import { type SkinId } from '@/objects/profile/SkinId'
import { type ReleaseId } from '@/objects/system/ReleaseId'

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
