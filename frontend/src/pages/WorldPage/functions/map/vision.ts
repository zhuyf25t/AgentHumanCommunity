import { TileSchema, type Tile } from '../../../../apis/world/objects/Tile'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { tileIndex } from './terrain'

// 起点和目标均在格网内。端点不挡自身，两个方向的舍入在斜率相同时可能不同。
function clearRay(grid: TerrainGrid, from: Tile, to: Tile): boolean {
  let { x, y } = from
  const dx = Math.abs(to.x - x)
  const dy = -Math.abs(to.y - y)
  const sx = x < to.x ? 1 : -1
  const sy = y < to.y ? 1 : -1
  let error = dx + dy
  while (x !== to.x || y !== to.y) {
    const twice = 2 * error
    if (twice >= dy) { error += dy; x += sx }
    if (twice <= dx) { error += dx; y += sy }
    if (x === to.x && y === to.y) break
    if (grid.cells[y * grid.width + x] === 'OpaqueBarrier') return false
  }
  return true
}

export function visibleTiles(grid: TerrainGrid, from: Tile, radius: number): ReadonlySet<number> {
  const visible = new Set<number>()
  if (tileIndex(grid, from) < 0 || !Number.isInteger(radius) || radius < 0) return visible
  const xMax = Math.min(grid.width - 1, from.x + radius)
  const yMax = Math.min(grid.height - 1, from.y + radius)
  for (let y = Math.max(0, from.y - radius); y <= yMax; y++) {
    for (let x = Math.max(0, from.x - radius); x <= xMax; x++) {
      if ((x - from.x) ** 2 + (y - from.y) ** 2 > radius ** 2) continue
      const to = TileSchema.parse({ x, y })
      if (clearRay(grid, from, to) || clearRay(grid, to, from)) visible.add(y * grid.width + x)
    }
  }
  return visible
}
