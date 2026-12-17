import { type AvatarLook } from './AvatarLook'
import { type CircleShape } from './CircleShape'
import { type Pos } from '../../../objects/map/Pos'

export type WorldFrame = Readonly<{
  center: Pos
  self: AvatarLook
  others: readonly AvatarLook[]
  circles: readonly CircleShape[]
  visible: ReadonlySet<number>
  stepMs: number
}>
