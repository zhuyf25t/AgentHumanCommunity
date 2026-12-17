import type { Tile } from '../../../../apis/world/objects/Tile'
import type { SceneId } from '../../../../apis/world/objects/campus/SceneId'
import type { Terrain } from '../../objects/map/Terrain'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'

export function tileIndex(grid: TerrainGrid, tile: Tile): number {
  const { x, y } = tile
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
      x >= grid.width || y >= grid.height) return -1
  return y * grid.width + x
}

export function terrainAt(grid: TerrainGrid, tile: Tile): Terrain | null {
  return grid.cells[tileIndex(grid, tile)] ?? null
}

export function canStand(grid: TerrainGrid, tile: Tile): boolean {
  const i = tileIndex(grid, tile)
  return i >= 0 && grid.cells[i] === 'Walkable' && !grid.portals.has(i)
}

export function portalAt(grid: TerrainGrid, entrance: Tile): SceneId | null {
  const i = tileIndex(grid, entrance)
  return i < 0 ? null : grid.portals.get(i) ?? null
}
