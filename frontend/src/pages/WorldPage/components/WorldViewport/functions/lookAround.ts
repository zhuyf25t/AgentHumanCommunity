import type { Tile } from '@/apis/world/objects/Tile'
import { TileSchema } from '@/apis/world/objects/Tile'
import type { Facing } from '@/apis/world/objects/movement/Facing'
import { tileIndex } from '../../../functions/map/terrain'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'

const REACH = 2
const ahead = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] } as const

/** 身边两格内能看的东西，近的在前。一样近时，先看面朝的那一处。 */
export function lookAround(
  grid: TerrainGrid, inspect: ReadonlyMap<number, string>, visible: ReadonlySet<number>, from: Tile, facing: Facing
): readonly Tile[] {
  const [fx, fy] = ahead[facing]
  const found: { tile: Tile; far: number }[] = []
  for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
    const x = from.x + dx, y = from.y + dy
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) continue
    const tile = TileSchema.parse({ x, y })
    const i = tileIndex(grid, tile)
    if (!visible.has(i) || !inspect.has(i)) continue
    found.push({ tile, far: Math.hypot(dx, dy) - (dx * fx + dy * fy > 0 ? 0.3 : 0) })
  }
  return found.sort((a, b) => a.far - b.far).map(item => item.tile)
}
