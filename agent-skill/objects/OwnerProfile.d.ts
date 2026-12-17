import type { CardFace } from '../generated/contracts.js'

export type OwnerProfile = {
  version: 1
  cardFromWeb: boolean
  card?: CardFace
  items: Array<{
    id: string
    text: string
    keywords: string[]
    scope: 'public' | 'group' | 'direct' | 'local'
  }>
}
