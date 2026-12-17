import type { SceneArt } from '../../objects/map/SceneArt'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'

export function paintMinimap(canvas: HTMLCanvasElement, grid: TerrainGrid, art: SceneArt): void {
  const width = grid.width * grid.tileSizePx
  const height = grid.height * grid.tileSizePx
  if (grid.scene !== art.scene || grid.release !== art.release) {
    canvas.width = 0
    canvas.height = 0
    return
  }
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  context.imageSmoothingEnabled = false
  context.drawImage(art.ground, 0, 0, width, height)
  context.drawImage(art.foreground, 0, 0, width, height)
}
