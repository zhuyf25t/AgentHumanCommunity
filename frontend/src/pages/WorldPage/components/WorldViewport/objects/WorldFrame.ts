import { type AvatarLook } from './AvatarLook'
import { type CircleShape } from './CircleShape'
import type { Tile } from '../../../../../apis/world/objects/Tile'
import { type Pos } from '../../../objects/map/Pos'
import type { PilotTarget } from '../../../objects/map/PilotTarget'

export type WorldFrame = Readonly<{
  center: Pos
  motion?: PilotTarget['motion']
  self: AvatarLook
  others: readonly AvatarLook[]
  circles: readonly CircleShape[]
  visible: ReadonlySet<number>
  stepMs: number
  /** 正在看，或者按 E 就能看的那一格。 */
  look?: Tile | null
}>
