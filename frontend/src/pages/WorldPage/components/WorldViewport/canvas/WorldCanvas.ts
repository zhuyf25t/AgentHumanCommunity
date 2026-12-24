import { type AccountId } from '@/objects/identity/AccountId'
import { type Tile } from '@/objects/world/Tile'
import { type Hp } from '@/objects/world/Hp'
import { type WorldFrame } from '../objects/WorldFrame'
import { type SceneArt } from '@/pages/WorldPage/objects/map/SceneArt'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'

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
