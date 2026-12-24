import { type SkinId } from '@/objects/profile/SkinId'

export type CardPreviewData = {
  displayName: string
  skinId: SkinId
  bio: string
  tags: readonly string[]
  about?: string
}
