import { type ReleaseId } from '../../../../apis/system/objects/ReleaseId'
import { type MapMeta } from '../../../../apis/world/objects/campus/MapMeta'
import { type SceneId } from '../../../../apis/world/objects/campus/SceneId'
import { type Terrain } from './Terrain'

export type TerrainGrid = Readonly<MapMeta & {
  release: ReleaseId
  cells: readonly Terrain[]
  portals: ReadonlyMap<number, SceneId>
}>
