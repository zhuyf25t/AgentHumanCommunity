import type { CameraView } from '../../../objects/map/CameraView'
import { bubbleLeft, nameCenter, tailBase } from '../functions/bubbleLayout'
import type { DrawnAvatar } from '../objects/DrawnAvatar'
import type { SpeechBubble } from '../objects/SpeechBubble'
import type { WorldFrame } from '../objects/WorldFrame'

const font = '"Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif'
const agentColor = '#c964cf'

// 名牌和气泡里 1px 该画多大。大屏上与 styles.css 的 hud-scale 一起放大，不让名字显得太小。
function labelUnit({ dpr }: CameraView): number {
  return window.innerWidth >= 2200 && window.innerHeight >= 1200 ? dpr * 1.25 : dpr
}

function plateBox(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number, strong = false) {
  ctx.font = `${strong ? 700 : 500} ${12 * dpr}px ${font}`
  const width = ctx.measureText(text).width + 18 * dpr
  const height = 20 * dpr
  return new DOMRectReadOnly(x - width / 2, y - height / 2, width, height)
}

function namePlate(
  ctx: CanvasRenderingContext2D, text: string, color: string,
  x: number, y: number, dpr: number, strong = false
): DOMRectReadOnly {
  const box = plateBox(ctx, text, x, y, dpr, strong)
  const { width, height } = box
  ctx.fillStyle = 'rgba(14,21,28,0.78)'
  ctx.beginPath()
  ctx.roundRect(box.left, box.top, width, height, height / 2)
  ctx.fill()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(box.left + 9 * dpr, y, 3 * dpr, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = strong ? color : '#eef3f6'
  ctx.fillText(text, x + 4 * dpr, y + 0.5 * dpr)
  return box
}

function paintBubble(
  ctx: CanvasRenderingContext2D, bubble: SpeechBubble, view: CameraView, now: number,
  x: number, nameY: number, below: boolean, people: readonly DOMRectReadOnly[], labels: DOMRectReadOnly[]
) {
  const { scale, width: viewportWidth } = view
  const dpr = labelUnit(view)
  const { at, durationMs, lines, viaAgent } = bubble
  const age = Math.max(0, now - at)
  if (age >= durationMs || !lines.length) return
  ctx.globalAlpha *= Math.min(1, (durationMs - age) / 400)
  ctx.font = `500 ${12 * dpr}px ${font}`
  const width = Math.round(Math.max(...lines.map(line => ctx.measureText(line).width)) + 16 * dpr)
  const height = (lines.length * 16 + 10) * dpr
  const tail = 5 * dpr
  const sign = below ? -1 : 1
  const lift = Math.max(0, 1 - age / 140) * 4
  const tip = nameY - sign * (14 + lift) * dpr
  const top = Math.round(below ? tip + tail : tip - tail - height)
  const left = Math.round(bubbleLeft(x, top, top + height, width,
    8 * scale + 4 * dpr, people, labels, viewportWidth))
  labels.push(new DOMRectReadOnly(left, top, width, height))
  const edge = below ? top : top + height
  const base = tailBase(x, left, width, tail + 3 * dpr)
  function box(color: string, stroke: number) {
    ctx.fillStyle = color
    ctx.fillRect(left - stroke, top - stroke, width + 2 * stroke, height + 2 * stroke)
    ctx.beginPath()
    ctx.moveTo(base - tail - stroke, edge - sign * dpr)
    ctx.lineTo(x, tip + sign * (stroke * 2 - dpr))
    ctx.lineTo(base + tail + stroke, edge - sign * dpr)
    ctx.fill()
  }
  box(viaAgent ? agentColor : '#2a3641', dpr)
  box('#f4f1e8', 0)
  ctx.fillStyle = '#1d232b'
  lines.forEach((line, i) => ctx.fillText(line, left + width / 2, top + (13.5 + 16 * i) * dpr))
}

// 名牌被挤到别的行时，用一根细线连回本人，免得认错。
function leader(ctx: CanvasRenderingContext2D, box: DOMRectReadOnly, x: number, end: number, dpr: number) {
  const inset = 10 * dpr
  const start = end > box.bottom ? box.bottom : box.top
  ctx.beginPath()
  ctx.moveTo(Math.max(box.left + inset, Math.min(box.right - inset, x)), start)
  ctx.lineTo(x, end)
  ctx.strokeStyle = 'rgba(14,21,28,0.78)'
  ctx.lineWidth = 2 * dpr
  ctx.stroke()
}

export function paintLabels(
  ctx: CanvasRenderingContext2D, view: CameraView, frame: WorldFrame,
  actors: readonly DrawnAvatar[], now: number
): void {
  const { scale, tileSizePx: size, originX, originY } = view
  const dpr = labelUnit(view)
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const labels: DOMRectReadOnly[] = []
  for (const circle of frame.circles) {
    const x = ((circle.center.x + 0.5) * size - originX) * scale
    const y = ((circle.center.y + 0.5 - circle.radius) * size - originY - 6) * scale
    labels.push(namePlate(ctx, circle.label, circle.style.color, x, y, dpr, true))
  }
  const occupied = new Set(actors.map(({ look }) => look.tile.x + ',' + look.tile.y))
  const anchors = [...actors].sort((a, b) => Number(b.self) - Number(a.self)).map(actor => {
    const { tile, controller, name, faded } = actor.look
    const agent = controller.kind === 'Agent'
    const below = occupied.has(tile.x + ',' + (tile.y - 1)) && !occupied.has(tile.x + ',' + (tile.y + 1))
    const x = (actor.x + size / 2) * scale
    const foot = (actor.y + size) * scale
    let nameY = foot + (below ? 5 : agent ? -26 : -22) * scale
    const bounds = new DOMRectReadOnly(x - 6 * scale, foot - (agent ? 21 : 18) * scale, 12 * scale,
      (agent ? 19 : 16) * scale)
    let plate: { text: string; color: string; x: number; box: DOMRectReadOnly; moved: boolean } | null = null
    if (name) {
      ctx.font = `500 ${12 * dpr}px ${font}`
      const center = nameCenter(x, nameY, ctx.measureText(name).width + 18 * dpr, 20 * dpr, view.width, labels, below)
      const moved = Math.abs(center.y - nameY) > 1
      nameY = center.y
      const box = plateBox(ctx, name, center.x, nameY, dpr)
      labels.push(box)
      plate = { text: name, color: agent ? agentColor : '#f28c28', x: center.x, box, moved }
    }
    return { actor, x, nameY, below, bounds, plate, faded }
  })
  // 线先画，名牌再盖上去，不划过别人的名字。
  for (const { plate, bounds, x, below, faded } of anchors) {
    if (!plate?.moved) continue
    ctx.globalAlpha = faded ? 0.4 : 1
    leader(ctx, plate.box, x, below ? bounds.bottom + 2 * scale : bounds.top - scale, dpr)
  }
  for (const { actor, bounds, plate, nameY, faded } of anchors) {
    ctx.globalAlpha = faded ? 0.4 : 1
    if (plate) namePlate(ctx, plate.text, plate.color, plate.x, nameY, dpr)
    if (actor.stacked) {
      const extra = '+' + actor.stacked
      ctx.font = `700 ${11 * dpr}px ${font}`
      ctx.strokeStyle = '#0e151c'
      ctx.lineWidth = 3 * dpr
      ctx.strokeText(extra, bounds.right + 4 * dpr, bounds.top)
      ctx.fillStyle = '#eef3f6'
      ctx.fillText(extra, bounds.right + 4 * dpr, bounds.top)
    }
  }
  for (const anchor of anchors) {
    const { actor, x, nameY, below } = anchor
    if (!actor.bubble) continue
    ctx.globalAlpha = actor.look.faded ? 0.4 : 1
    const people = anchors.filter(other => other !== anchor).map(other => other.bounds)
    paintBubble(ctx, actor.bubble, view, now, x, nameY, below, people, labels)
  }
  for (const { actor, x, nameY, below } of anchors) {
    if (!actor.hit) continue
    const progress = Math.max(0, now - actor.hit.at) / 900
    if (progress >= 1) continue
    ctx.globalAlpha = 1 - progress
    ctx.font = `800 ${15 * dpr}px ${font}`
    ctx.lineWidth = 3 * dpr
    ctx.strokeStyle = 'rgba(14,21,28,0.9)'
    // 从名牌上方升起，不盖住名字。
    const rest = (actor.y - 14) * scale
    const y = (below ? rest : Math.min(rest, nameY - 20 * dpr)) - 10 * progress * scale
    const text = '−' + actor.hit.damage
    ctx.strokeText(text, x, y)
    ctx.fillStyle = '#e8604c'
    ctx.fillText(text, x, y)
  }
  ctx.restore()
}
