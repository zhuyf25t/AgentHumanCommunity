import { describeArtFailure } from '../../../../../platform/art/describeArtFailure'
import type { AccountId } from '../../../../../apis/identity/objects/AccountId'
import { TileSchema, type Tile } from '../../../../../apis/world/objects/Tile'
import type { Hp } from '../../../../../apis/world/objects/avatars/Hp'
import type { SpriteAtlas } from '../../../../../platform/art/objects/SpriteAtlas'
import { loadSpriteAtlas, readSpriteAtlas, subscribeSpriteAtlas } from '../../../../../platform/art/spriteAtlas'
import { cameraView, screenTile } from '../../../functions/map/camera'
import { canStand, tileIndex } from '../../../functions/map/terrain'
import type { CameraView } from '../../../objects/map/CameraView'
import type { Pos } from '../../../objects/map/Pos'
import type { SceneArt } from '../../../objects/map/SceneArt'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'
import { bubbleLines, bubbleMs } from '../functions/bubbleLayout'
import { advance, followTarget, walkFrame } from '../functions/chase'
import { clockHour, skyAt } from '../functions/daylight'
import { followPilot, pilotPosition, type PilotMotion } from '../functions/pilotMotion'
import type { Chase } from '../objects/Chase'
import type { DrawnAvatar } from '../objects/DrawnAvatar'
import type { Sky } from '../objects/Sky'
import type { SpeechBubble } from '../objects/SpeechBubble'
import type { WorldCanvas } from '../objects/WorldCanvas'
import type { WorldFrame } from '../objects/WorldFrame'
import { paintLabels } from './paintLabels'
import { paintLookMark } from './paintLookMark'
import { paintWorld } from './paintWorld'

function context() {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D')
  return ctx
}

function fit(canvas: HTMLCanvasElement, width: number, height: number): void {
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
}

export async function mountWorldCanvas(
  host: HTMLElement, grid: TerrainGrid, art: SceneArt, signal: AbortSignal,
  onError?: (message: string) => void
): Promise<WorldCanvas> {
  signal.throwIfAborted()
  if (grid.scene !== art.scene || grid.release !== art.release) throw new Error('画面与地图版本不符')
  let atlas: SpriteAtlas
  const unsubscribe = subscribeSpriteAtlas(() => {
    const ready = readSpriteAtlas()
    if (ready && ready.release === art.release && mounted) {
      atlas = ready
      wake()
    }
  })
  let mounted = false
  signal.addEventListener('abort', unsubscribe, { once: true })
  let ctx: CanvasRenderingContext2D
  let buffer: CanvasRenderingContext2D
  let shade: CanvasRenderingContext2D
  let observer: ResizeObserver
  try {
    const cached = readSpriteAtlas()
    atlas = cached?.release === grid.release ? cached : await loadSpriteAtlas(grid.release)
    signal.throwIfAborted()
    ctx = context()
    buffer = context()
    shade = context()
    observer = new ResizeObserver(resize)
  } catch (cause) {
    unsubscribe()
    throw cause
  } finally {
    signal.removeEventListener('abort', unsubscribe)
  }
  const canvas = ctx.canvas
  canvas.className = 'absolute inset-0 block h-full w-full cursor-pointer [image-rendering:pixelated]'
  canvas.dataset.testid = 'world-canvas'
  canvas.tabIndex = -1
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '世界地图，你位于画布中央')
  const chases = new Map<AccountId, Chase>()
  const hits = new Map<AccountId, { damage: Hp; at: number }>()
  const bubbles = new Map<AccountId, SpeechBubble>()
  let rejection: { tile: Tile; at: number } | null = null
  let targetMark: { tile: Tile; paintedAt: number | null } | null = null
  let selfMoving: number | null = null
  let path: PilotMotion | null = null
  let lastCenter: Pos | null = null
  let lastMotion = 0
  let frame: WorldFrame | null = null
  let painted: CameraView | null = null
  let sky: { at: number; value: Sky } | null = null
  let animation: number | undefined
  let timer: number | undefined
  let width = 0
  let height = 0

  function resize(): void {
    if (!mounted) return
    const box = host.getBoundingClientRect()
    width = box.width
    height = box.height
    painted = null
    wake()
  }

  function wake(): void {
    if (!mounted || animation !== undefined) return
    window.clearTimeout(timer)
    timer = undefined
    animation = requestAnimationFrame(now => {
      animation = undefined
      if (!mounted) return
      try { draw(now) }
      catch (cause) {
        destroy()
        onError?.(describeArtFailure(cause, '地图绘制失败，请重试'))
      }
    })
  }

  function update(next: WorldFrame) {
    if (!mounted) return
    const now = performance.now()
    if (frame?.self.accountId !== next.self.accountId) {
      chases.clear()
      hits.clear()
      bubbles.clear()
      rejection = null
      targetMark = null
      selfMoving = null
      painted = null
      path = null
      lastCenter = null
    }
    path = followPilot(path, lastCenter, next, now)
    if (frame?.others !== next.others || frame.visible !== next.visible ||
        frame.self.accountId !== next.self.accountId) {
      const seen = new Set<AccountId>()
      for (const { accountId, tile } of next.others) {
        if (!next.visible.has(tileIndex(grid, tile))) continue
        seen.add(accountId)
        chases.set(accountId, followTarget(chases.get(accountId) ?? null, tile, now, next.stepMs))
      }
      for (const id of chases.keys()) {
        if (seen.has(id)) continue
        chases.delete(id)
        hits.delete(id)
        bubbles.delete(id)
      }
    }
    frame = next
    wake()
  }

  function placeActors(input: WorldFrame, center: Pos, view: CameraView, now: number): readonly DrawnAvatar[] {
    if (now - lastMotion >= 120) selfMoving = null
    const { originX, originY, tileSizePx: size } = view
    const ordered = [input.self, ...input.others.filter(look => chases.has(look.accountId))]
    const counts = new Map<number, number>()
    for (const { tile } of ordered) {
      const index = tileIndex(grid, tile)
      counts.set(index, (counts.get(index) ?? 0) + 1)
    }
    const depths = new Map<number, number>()
    const actors: DrawnAvatar[] = []
    for (const look of ordered) {
      const { accountId: id, tile } = look
      const self = look === input.self
      let pos = center
      let movingSince = selfMoving
      if (!self) {
        const previous = chases.get(id)
        if (!previous) continue
        let next = advance(previous, now, input.stepMs)
        if (next.movingSince !== null) {
          const through = TileSchema.parse({ x: Math.floor(next.pos.x), y: Math.floor(next.pos.y) })
          if (!input.visible.has(tileIndex(grid, through)) || !canStand(grid, through)) {
            next = { ...next, pos: next.to, movingSince: null }
          }
        }
        chases.set(id, next)
        pos = next.pos
        movingSince = next.movingSince
      }
      const index = tileIndex(grid, tile)
      const depth = depths.get(index) ?? 0
      depths.set(index, depth + 1)
      const offset = (depth % 2 ? -1 : 1) * Math.min(5, Math.ceil(depth / 2) * 3)
      const hit = hits.get(id) ?? null
      const shake = hit ? [1, -1, 2, -2, 1, 0][Math.floor((now - hit.at) / 60)] ?? 0 : 0
      actors.push({
        look, self, step: walkFrame(movingSince, now, input.stepMs),
        x: Math.round((pos.x - 0.5) * size) - originX + offset + shake,
        y: Math.round((pos.y - 0.5) * size) - originY,
        stacked: depth === 0 ? (counts.get(index) ?? 1) - 1 : 0,
        hit, bubble: bubbles.get(id) ?? null
      })
    }
    // 同一行内稳定排序，先画选择优先级最低的人。
    return actors.reverse().sort((a, b) => a.y - b.y)
  }

  function draw(now: number): void {
    if (!frame || !path) return
    // 本人、镜头和点选坐标共用一次采样。画布空闲时无需持续请求动画帧。
    const center = pilotPosition(path, now)
    const view = cameraView(center, width, height, window.devicePixelRatio || 1, grid.tileSizePx)
    if (!view) { painted = null; return }
    if (lastCenter && (center.x !== lastCenter.x || center.y !== lastCenter.y)) {
      if (selfMoving === null || now - lastMotion >= 120) selfMoving = now
      lastMotion = now
    }
    lastCenter = center
    fit(canvas, view.width, view.height)
    fit(buffer.canvas, view.bufferWidth, view.bufferHeight)
    fit(shade.canvas, view.bufferWidth, view.bufferHeight)
    if (!sky || now - sky.at >= 30_000) {
      sky = { at: now, value: skyAt(clockHour(new Date(), location.search, navigator.webdriver)) }
    }
    if (rejection && now - rejection.at >= 450) rejection = null
    if (targetMark && (!frame.visible.has(tileIndex(grid, targetMark.tile)) ||
        (targetMark.paintedAt !== null && now - targetMark.paintedAt >= 500))) targetMark = null
    for (const [id, hit] of hits) if (now - hit.at >= 900) hits.delete(id)
    for (const [id, b] of bubbles) if (now - b.at >= b.durationMs) bubbles.delete(id)
    const actors = placeActors(frame, center, view, now)
    paintWorld(buffer, shade, grid, view, frame, art, atlas, actors, sky.value, now, rejection)
    if (frame.look && frame.visible.has(tileIndex(grid, frame.look))) paintLookMark(buffer, view, frame.look)
    // 本地短暂指示已点选的落点，不预测服务器接受与否，也不修改路线。
    if (targetMark) {
      const { tile } = targetMark
      const { tileSizePx: size, originX, originY } = view
      buffer.save()
      buffer.strokeStyle = '#5bbf6a'
      buffer.strokeRect(tile.x * size - originX + 0.5, tile.y * size - originY + 0.5, size - 1, size - 1)
      buffer.restore()
    }
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(buffer.canvas, 0, 0, view.bufferWidth * view.scale, view.bufferHeight * view.scale)
    paintLabels(ctx, view, frame, actors, now)
    painted = view
    if (targetMark && targetMark.paintedAt === null) {
      targetMark.paintedAt = performance.now()
      Object.assign(canvas.dataset, {
        targetX: targetMark.tile.x, targetY: targetMark.tile.y, targetAt: targetMark.paintedAt
      })
    } else if (!targetMark && canvas.dataset.targetAt) {
      delete canvas.dataset.targetX
      delete canvas.dataset.targetY
      delete canvas.dataset.targetAt
    }
    Object.assign(canvas.dataset, {
      selfX: center.x, selfY: center.y, tileX: frame.self.tile.x, tileY: frame.self.tile.y,
      originX: view.originX, originY: view.originY, tileSize: view.tileSizePx, scale: view.scale, dpr: view.dpr
    })
    if (frame.look) canvas.dataset.look = frame.look.x + ',' + frame.look.y
    else delete canvas.dataset.look
    scheduleNext(now)
  }

  function scheduleNext(now: number): void {
    if ((path && now < path.start + path.duration) || selfMoving !== null || rejection || hits.size ||
        [...chases.values()].some(chase => chase.movingSince !== null)) return wake()
    let next = (sky?.at ?? now) + 30_000
    if (targetMark && targetMark.paintedAt !== null) next = Math.min(next, targetMark.paintedAt + 500)
    for (const { at, durationMs } of bubbles.values()) {
      const fadeAt = at + durationMs - 400
      if (now < at + 140 || now >= fadeAt) return wake()
      next = Math.min(next, fadeAt)
    }
    timer = window.setTimeout(wake, Math.max(1, next - now))
  }

  function destroy(): void {
    if (!mounted) return
    mounted = false
    painted = null
    frame = null
    signal.removeEventListener('abort', destroy)
    window.removeEventListener('resize', resize)
    observer.disconnect()
    if (animation !== undefined) cancelAnimationFrame(animation)
    window.clearTimeout(timer)
    chases.clear()
    hits.clear()
    bubbles.clear()
    unsubscribe()
    canvas.remove()
  }

  mounted = true
  signal.addEventListener('abort', destroy, { once: true })
  try {
    host.appendChild(canvas)
    observer.observe(host)
    window.addEventListener('resize', resize)
    resize()
  } catch (cause) {
    destroy()
    throw cause
  }
  return {
    update, destroy,
    setArt(next, candidate = grid) {
      if (!mounted || next.scene !== grid.scene || next.release !== candidate.release ||
          candidate.scene !== grid.scene || grid.cells !== candidate.cells || grid.portals !== candidate.portals) return
      const matching = next.release === atlas.release ? atlas : readSpriteAtlas()
      if (matching?.release !== next.release) return
      grid = candidate
      art = next
      atlas = matching
      wake()
    },
    tileAt(clientX, clientY) {
      if (!painted || !mounted) return null
      const rect = host.getBoundingClientRect()
      const x = clientX - rect.left
      const y = clientY - rect.top
      if (width !== rect.width || height !== rect.height || painted.dpr !== (window.devicePixelRatio || 1) ||
          !(x >= 0 && y >= 0 && x < width && y < height)) return null
      const tile = screenTile(painted, x, y)
      return tileIndex(grid, tile) < 0 ? null : tile
    },
    hit(target, damage) {
      if (!mounted || (target !== frame?.self.accountId && !chases.has(target))) return
      hits.set(target, { damage, at: performance.now() })
      wake()
    },
    say(author, text, viaAgent) {
      if (!mounted || (author !== frame?.self.accountId && !chases.has(author))) return
      const lines = bubbleLines(text)
      if (!lines.length) return
      bubbles.set(author, { lines, viaAgent, at: performance.now(), durationMs: bubbleMs(text) })
      wake()
    },
    markTarget(tile) {
      const i = tileIndex(grid, tile)
      if (!mounted || !frame?.visible.has(i) || (!canStand(grid, tile) && !grid.portals.has(i))) return
      rejection = null
      targetMark = { tile, paintedAt: null }
      wake()
    },
    flashRejected(tile) {
      if (!mounted || !frame?.visible.has(tileIndex(grid, tile))) return
      targetMark = null
      rejection = { tile, at: performance.now() }
      wake()
    }
  }
}
