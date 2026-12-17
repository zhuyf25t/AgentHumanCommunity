import { TileSchema, type Tile } from '../../../../apis/world/objects/Tile'
import type { MapMeta } from '../../../../apis/world/objects/campus/MapMeta'

export function minimapHeightPx(map: MapMeta | null): number {
  return map ? Math.round(184 * map.height / map.width) : 138
}

export function tileToFraction(tile: Tile, map: MapMeta): { fx: number; fy: number } {
  return { fx: (tile.x + 0.5) / map.width, fy: (tile.y + 0.5) / map.height }
}

export function fractionToTile(fx: number, fy: number, map: MapMeta): Tile {
  const axis = (value: number, length: number) => Math.max(0, Math.min(length - 1, Math.floor(value * length)))
  return TileSchema.parse({ x: axis(fx, map.width), y: axis(fy, map.height) })
}

export function parseTileInput(x: string, y: string, map: MapMeta): Tile | null {
  if (!/^\d+$/.test(x.trim()) || !/^\d+$/.test(y.trim())) return null
  if (Number(x) >= map.width || Number(y) >= map.height) return null
  return TileSchema.parse({ x: Number(x), y: Number(y) })
}

export function nextZoom(zoom: number, deltaY: number): number {
  const next = deltaY < 0 ? zoom * 1.25 : deltaY > 0 ? zoom / 1.25 : zoom
  return Math.max(1, Math.min(6, next))
}
