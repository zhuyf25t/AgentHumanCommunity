import { type AccountId } from '../../../../../apis/identity/objects/AccountId'
import { type Tile } from '../../../../../apis/world/objects/Tile'
import { type Hp } from '../../../../../apis/world/objects/avatars/Hp'
import { type WorldFrame } from './WorldFrame'
import { type SceneArt } from '../../../objects/map/SceneArt'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'

export interface WorldCanvas {
  update(frame: WorldFrame): void
  setArt(art: SceneArt, grid?: TerrainGrid): void
  tileAt(clientX: number, clientY: number): Tile | null
  hit(target: AccountId, damage: Hp): void
  say(author: AccountId, text: string, viaAgent: boolean): void
  markTarget(tile: Tile): void
  flashRejected(tile: Tile): void
  destroy(): void
}
