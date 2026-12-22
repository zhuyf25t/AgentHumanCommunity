import type { Tile } from '../../../../apis/world/objects/Tile'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { nextTile } from '../control/pilot'
import { canStand, tileIndex } from './terrain'

const directions = ['N', 'E', 'S', 'W'] as const

/**
 * 找离脚下最近的门前格。门格本身站不上去，只能停在它的上下左右。
 * 走到别人身边也用它：人和门一样，停在旁边的空格。
 * 服务端只在视野内寻路，这里也只走看得见的格子。走不到时返回 null。
 */
export function doorstep(
  grid: TerrainGrid, from: Tile, entrance: Tile,
  visible: ReadonlySet<number>, taken: ReadonlySet<number>
): Tile | null {
  const seen = new Set([tileIndex(grid, from)])
  let edge: readonly Tile[] = [from]
  while (edge.length) {
    const next: Tile[] = []
    for (const tile of edge) {
      const beside = Math.abs(tile.x - entrance.x) + Math.abs(tile.y - entrance.y) === 1
      if (beside && (tile === from || !taken.has(tileIndex(grid, tile)))) return tile
      for (const direction of directions) {
        const { x, y } = tile
        if ((direction === 'W' && x === 0) || (direction === 'N' && y === 0)) continue
        const step = nextTile(tile, direction)
        const i = tileIndex(grid, step)
        if (seen.has(i) || !visible.has(i) || !canStand(grid, step)) continue
        seen.add(i)
        next.push(step)
      }
    }
    edge = next
  }
  return null
}
