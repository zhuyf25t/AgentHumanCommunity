import { type CircleId } from '../../../../../apis/social/objects/circles/CircleId'
import { type Tile } from '../../../../../apis/world/objects/Tile'
import { type CircleStyle } from '../../../objects/map/CircleStyle'

export type CircleShape = Readonly<{
  id: CircleId
  center: Tile
  radius: number
  style: CircleStyle
  label: string
}>

