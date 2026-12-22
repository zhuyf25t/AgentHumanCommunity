import type { Tile } from '../../../../../apis/world/objects/Tile'
import type { CameraView } from '../../../objects/map/CameraView'

const ARM = 4

/** 给能看的那一格描上四个角。静止不闪，不为它多画一帧。 */
export function paintLookMark(ctx: CanvasRenderingContext2D, view: CameraView, tile: Tile): void {
  const { tileSizePx: size, originX, originY } = view
  const left = tile.x * size - originX, top = tile.y * size - originY
  ctx.save()
  for (const [color, shift] of [['rgba(14,21,28,0.65)', 1], ['#f6e7b4', 0]] as const) {
    ctx.fillStyle = color
    for (const right of [false, true]) for (const bottom of [false, true]) {
      const x = left + (right ? size - 1 : 0) + shift, y = top + (bottom ? size - 1 : 0) + shift
      ctx.fillRect(right ? x - ARM + 1 : x, y, ARM, 1)
      ctx.fillRect(x, bottom ? y - ARM + 1 : y, 1, ARM)
    }
  }
  ctx.restore()
}
