import type { CameraView } from '../../../objects/map/CameraView'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'
import type { Sky } from '../objects/Sky'

const around = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const edges = new Map<string, HTMLCanvasElement | null>()

// 紧挨着可见格的一圈暗部，从亮到暗按像素抖动过渡。同一种边角只画一次，之后反复贴。
function edge(mask: number, size: number, color: string): HTMLCanvasElement | null {
  const key = mask + '/' + size + '/' + color
  const cached = edges.get(key)
  if (cached !== undefined) return cached
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = color
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let nearest = Infinity
      around.forEach(([dx, dy], bit) => {
        if (!(mask & 1 << bit)) return
        const across = dx < 0 ? x + 1 : dx > 0 ? size - x : 0
        const down = dy < 0 ? y + 1 : dy > 0 ? size - y : 0
        nearest = Math.min(nearest, Math.hypot(across, down))
      })
      const grain = ((bayer[(y % 4) * 4 + x % 4] ?? 0) + 0.5) / 16
      const level = Math.min(4, Math.floor(nearest / size * 4 + grain)) / 4
      if (level === 0) continue
      ctx.globalAlpha = level
      ctx.fillRect(x, y, 1, 1)
    }
  }
  edges.set(key, ctx ? canvas : null)
  return ctx ? canvas : null
}

// 视野以外压暗。白天轻一些，仍看得清校园的样子；入夜随灯光加深。
export function paintVision(
  ctx: CanvasRenderingContext2D, grid: TerrainGrid, view: CameraView, visible: ReadonlySet<number>, sky: Sky
): void {
  const { bufferWidth, bufferHeight, originX, originY, tileSizePx: size } = view
  const sees = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < grid.width && y < grid.height && visible.has(y * grid.width + x)
  const color = 'rgb(12,18,30)'
  ctx.save()
  ctx.fillStyle = color
  ctx.globalAlpha = 0.44 + 0.14 * Math.min(1, sky.lamp)
  for (let y = Math.floor(originY / size); y * size < originY + bufferHeight; y++) {
    for (let x = Math.floor(originX / size); x * size < originX + bufferWidth; x++) {
      if (sees(x, y)) continue
      let mask = 0
      for (let bit = 0; bit < around.length; bit++) {
        const near = around[bit]
        if (near && sees(x + near[0], y + near[1])) mask |= 1 << bit
      }
      const shaded = mask ? edge(mask, size, color) : null
      if (shaded) ctx.drawImage(shaded, x * size - originX, y * size - originY)
      else ctx.fillRect(x * size - originX, y * size - originY, size, size)
    }
  }
  ctx.restore()
}
