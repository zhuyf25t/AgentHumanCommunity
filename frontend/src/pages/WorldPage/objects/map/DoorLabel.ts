import type { Tile } from '@/objects/world/Tile'

/** 大地图上一扇门的名牌。放不下名字时只留一个小点。 */
export type DoorLabel = Readonly<{
  tile: Tile
  name: string
  shown: boolean
  below: boolean
}>
