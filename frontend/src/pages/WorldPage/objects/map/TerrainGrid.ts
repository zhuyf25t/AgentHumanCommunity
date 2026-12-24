import { type ReleaseId } from '@/objects/system/ReleaseId'
import { type MapMeta } from '@/objects/world/MapMeta'
import { type SceneId } from '@/objects/world/SceneId'
import { type Terrain } from './Terrain'

export type TerrainGrid = Readonly<MapMeta & {
  release: ReleaseId
  cells: readonly Terrain[]
  portals: ReadonlyMap<number, SceneId>
}>
