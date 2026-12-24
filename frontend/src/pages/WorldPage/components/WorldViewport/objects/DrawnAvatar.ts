import { type Hp } from '@/objects/world/Hp'
import { type AvatarLook } from './AvatarLook'
import { type SpeechBubble } from './SpeechBubble'

export type DrawnAvatar = Readonly<{
  look: AvatarLook
  self: boolean
  x: number
  y: number
  step: 0 | 1 | 2
  stacked: number
  bubble: SpeechBubble | null
  hit: { damage: Hp; at: number } | null
}>
