import { type Pos } from '../../../objects/map/Pos'

export type Chase = Readonly<{
  pos: Pos
  to: Pos
  at: number
  movingSince: number | null
}>
