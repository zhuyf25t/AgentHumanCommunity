import { TileSchema, type Tile } from '../../../../apis/world/objects/Tile'
import type { CameraView } from '../../objects/map/CameraView'
import type { Pos } from '../../objects/map/Pos'

export function tileCenter(tile: Tile): Pos {
  return { x: tile.x + 0.5, y: tile.y + 0.5 }
}

export function cameraView(
  center: Pos, cssWidth: number, cssHeight: number, dpr: number, tileSizePx: number
): CameraView | null {
  const width = Math.round(cssWidth * dpr)
  const height = Math.round(cssHeight * dpr)
  if (![width, height, tileSizePx].every(n => Number.isSafeInteger(n) && n > 0) || dpr <= 0) return null
  const scale = height > 1.1 * width
    ? width / (13 * tileSizePx)
    : Math.min(width / (25 * tileSizePx), height / (15 * tileSizePx))
  const bufferWidth = Math.ceil(width / scale) + 1
  const bufferHeight = Math.ceil(height / scale) + 1
  return {
    width, height, dpr, scale, bufferWidth, bufferHeight, tileSizePx,
    originX: Math.round(center.x * tileSizePx) - Math.floor(bufferWidth / 2),
    originY: Math.round(center.y * tileSizePx) - Math.floor(bufferHeight / 2)
  }
}

export function screenTile(view: CameraView, cssX: number, cssY: number): Tile {
  const { dpr, scale, originX, originY, tileSizePx } = view
  return TileSchema.parse({
    x: Math.floor((cssX * dpr / scale + originX) / tileSizePx),
    y: Math.floor((cssY * dpr / scale + originY) / tileSizePx)
  })
}
