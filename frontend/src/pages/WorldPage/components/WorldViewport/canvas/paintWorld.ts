import type { Tile } from '../../../../../apis/world/objects/Tile'
import type { SpriteAtlas } from '../../../../../platform/art/objects/SpriteAtlas'
import { spriteFrame } from '../../../../../platform/art/spriteAtlas'
import { tileIndex } from '../../../functions/map/terrain'
import type { CameraView } from '../../../objects/map/CameraView'
import type { SceneArt } from '../../../objects/map/SceneArt'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'
import type { CircleShape } from '../objects/CircleShape'
import type { DrawnAvatar } from '../objects/DrawnAvatar'
import type { Sky } from '../objects/Sky'
import type { WorldFrame } from '../objects/WorldFrame'
import { paintTerrain } from './paintTerrain'

function paintRing(ctx: CanvasRenderingContext2D, view: CameraView, circle: CircleShape): void {
  const { style, center } = circle
  const { tileSizePx: size, originX, originY, bufferWidth, bufferHeight } = view
  const radius = Math.round(circle.radius * size)
  const cx = Math.round((center.x + 0.5) * size) - originX
  const cy = Math.round((center.y + 0.5) * size) - originY
  ctx.save()
  ctx.fillStyle = style.color
  // 按行填充，并把计算量限制在镜头里。圆周保持清晰的像素阶梯。
  for (let y = Math.max(-radius - 1, -cy); y <= Math.min(radius + 1, bufferHeight - cy); y++) {
    const outer = Math.ceil(Math.sqrt(Math.max(0, (radius + 1) ** 2 - y * y))) - 1
    const inner = Math.ceil(Math.sqrt(Math.max(0, (radius - 1) ** 2 - y * y)))
    if (style.fillAlpha && inner > 0) {
      ctx.globalAlpha = style.fillAlpha
      ctx.fillRect(cx - inner + 1, cy + y, 2 * inner - 1, 1)
      ctx.globalAlpha = 1
    }
    for (let x = Math.max(-outer, -cx); x <= Math.min(outer, bufferWidth - cx); x++) {
      if (Math.abs(x) < inner) { x = inner - 1; continue }
      if (style.dashed && Math.floor((Math.atan2(y, x) + Math.PI) * 12 / Math.PI) % 2) continue
      ctx.fillRect(cx + x, cy + y, 1, 1)
    }
  }
  ctx.restore()
}

function paintLight(
  shade: CanvasRenderingContext2D, sky: Sky, actors: readonly DrawnAvatar[], size: number
): void {
  const { width, height } = shade.canvas
  shade.save()
  shade.globalCompositeOperation = 'source-over'
  shade.clearRect(0, 0, width, height)
  shade.fillStyle = `rgba(${sky.r},${sky.g},${sky.b},${sky.a})`
  shade.fillRect(0, 0, width, height)
  if (sky.lamp > 0) {
    shade.globalCompositeOperation = 'destination-out'
    for (const actor of actors) {
      const x = actor.x + size / 2
      const y = actor.y + size / 2
      const radius = actor.self ? 46 : 24
      const peak = (actor.self ? 0.9 : 0.5) * sky.lamp
      const g = shade.createRadialGradient(x, y, 2, x, y, radius)
      g.addColorStop(0, `rgba(0,0,0,${peak})`)
      g.addColorStop(0.6, `rgba(0,0,0,${peak / 2})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      shade.fillStyle = g
      shade.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
  }
  shade.restore()
}

function paintActor(
  ctx: CanvasRenderingContext2D, atlas: SpriteAtlas, actor: DrawnAvatar, size: number, now: number
): void {
  const { x, y, look, hit, step } = actor
  const { hpRatio, controller } = look
  const frame = spriteFrame(atlas, look.skinId ?? atlas.defaultSkinId, look.facing, step)
  ctx.save()
  ctx.globalAlpha = look.faded ? 0.4 : 1
  ctx.fillStyle = controller.kind === 'Agent' ? 'rgba(201,100,207,0.55)' : 'rgba(242,140,40,0.55)'
  const left = x + Math.round((size - frame.width) / 2)
  const foot = y + size
  ctx.fillRect(left + 3, foot - 2, 10, 2)
  ctx.fillRect(left + 4, foot - 3, 8, 1)
  ctx.drawImage(atlas.image, frame.x, frame.y, frame.width, frame.height,
    left, foot - frame.height - 2, frame.width, frame.height)
  if (hit && now - hit.at < 240 && Math.floor((now - hit.at) / 80) % 2 === 0) {
    ctx.fillStyle = 'rgba(232,72,72,0.45)'
    ctx.fillRect(left + 3, foot - 16, 10, 13)
  }
  if (controller.kind === 'Agent' && hpRatio !== null) {
    ctx.fillStyle = 'rgba(14,21,28,0.8)'
    ctx.fillRect(left + 2, foot - 21, 12, 3)
    ctx.fillStyle = '#e8604c'
    ctx.fillRect(left + 3, foot - 20, Math.round(10 * hpRatio), 1)
  }
  ctx.restore()
}

export function paintWorld(
  ctx: CanvasRenderingContext2D, shade: CanvasRenderingContext2D,
  grid: TerrainGrid, view: CameraView, frame: WorldFrame,
  art: SceneArt, atlas: SpriteAtlas,
  actors: readonly DrawnAvatar[], sky: Sky, now: number,
  rejection: { tile: Tile; at: number } | null
): void {
  const { bufferWidth, bufferHeight, originX, originY, tileSizePx: size } = view
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#0e151c'
  ctx.fillRect(0, 0, bufferWidth, bufferHeight)
  paintTerrain(ctx, art, view, 'ground')
  for (const circle of frame.circles) {
    if (frame.visible.has(tileIndex(grid, circle.center))) paintRing(ctx, view, circle)
  }
  if (rejection && now - rejection.at < 450 && Math.floor((now - rejection.at) / 110) % 2 === 0) {
    ctx.strokeStyle = '#ff6b5e'
    ctx.strokeRect(rejection.tile.x * size - originX + 0.5, rejection.tile.y * size - originY + 0.5,
      size - 1, size - 1)
  }
  for (const actor of actors) paintActor(ctx, atlas, actor, size, now)
  paintTerrain(ctx, art, view, 'foreground')
  if (sky.a > 0.005) {
    paintLight(shade, sky, actors, size)
    ctx.drawImage(shade.canvas, 0, 0)
    if (sky.lamp > 0) {
      ctx.globalCompositeOperation = 'lighter'
      for (const actor of actors) {
        const x = actor.x + size / 2
        const y = actor.y + size / 2
        const radius = actor.self ? 30 : 14
        const g = ctx.createRadialGradient(x, y, 1, x, y, radius)
        g.addColorStop(0, `rgba(255,180,90,${(actor.self ? 0.16 : 0.08) * sky.lamp})`)
        g.addColorStop(1, 'rgba(255,180,90,0)')
        ctx.fillStyle = g
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
      }
      ctx.globalCompositeOperation = 'source-over'
    }
  }
  ctx.fillStyle = 'rgba(12,18,30,0.58)'
  for (let y = Math.floor(originY / size); y * size < originY + bufferHeight; y++) {
    for (let x = Math.floor(originX / size); x * size < originX + bufferWidth; x++) {
      if (x < 0 || y < 0 || x >= grid.width || y >= grid.height || !frame.visible.has(y * grid.width + x))
        ctx.fillRect(x * size - originX, y * size - originY, size, size)
    }
  }
  ctx.restore()
}
