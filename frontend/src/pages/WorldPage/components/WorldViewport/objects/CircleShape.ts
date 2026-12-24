import { type CircleId } from '@/objects/social/CircleId'
import { type Tile } from '@/objects/world/Tile'
import { type CircleStyle } from '../../../objects/map/CircleStyle'

export type CircleShape = Readonly<{
  id: CircleId
  center: Tile
  radius: number
  style: CircleStyle
  label: string
}>

