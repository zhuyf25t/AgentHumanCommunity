type Point = { readonly x: number; readonly y: number }
type Size = { readonly width: number; readonly height: number }

export const CARD_WIDTH = 256
// 常态高度用来对中；有拒绝原因或错误时更高，靠下边界按上限留位。
const CARD_HEIGHT = 122
const CARD_LIMIT = 190
// 左上角留给玩家卡片，两档宽度与 PlayerCardHud 一致；再窄就上下排。
const HUD_HEIGHT = 184
const hudWidth = (area: Size) => area.width < 616 ? 248 : 300
export const WIDE = 536
const GAP = 14

export type ZoneSpot = {
  /** 标牌位置与片区外框，均为占底图宽高的比例。 */
  readonly pin: Point
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}
export type CardPlace = { kind: 'beside'; side: 'left' | 'right'; left: number; top: number; tail: number } | { kind: 'bottom' }

// 地图尽量居中，只在会压到玩家卡片时右移；窄屏时从顶部排起，把余下的空间留给进入卡片。
export function mapBox(area: Size, picture: Size) {
  const wide = area.width >= WIDE
  const left = wide ? hudWidth(area) : 0
  const ratio = picture.width / picture.height
  const width = Math.max(0, Math.min(area.width - left, area.height * ratio))
  const height = width / ratio
  return { left: Math.max(left, (area.width - width) / 2), top: wide ? (area.height - height) / 2 : 0, width, height }
}

// 卡片贴在片区侧面，优先右侧，不遮住选中的那一块；窄屏改为停在底部。
export function cardPlace(area: Size, box: ReturnType<typeof mapBox>, zone: ZoneSpot): CardPlace {
  if (area.width < WIDE) return { kind: 'bottom' }
  const right = box.left + zone.right * box.width + GAP
  const side = right + CARD_WIDTH <= area.width ? 'right' : 'left'
  const left = side === 'right' ? right : Math.max(0, box.left + zone.left * box.width - GAP - CARD_WIDTH)
  const middle = box.top + (zone.top + zone.bottom) / 2 * box.height
  const lowest = Math.max(0, area.height - CARD_LIMIT)
  const top = Math.min(lowest, Math.max(left < hudWidth(area) ? HUD_HEIGHT : 0, middle - CARD_HEIGHT / 2))
  return { kind: 'beside', side, left, top, tail: Math.min(CARD_HEIGHT - 20, Math.max(16, middle - top)) }
}

function inside(p: Point, polygon: readonly Point[]): boolean {
  let hit = false
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]
    if (b && a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit
  })
  return hit
}

function edgeDistance(p: Point, polygon: readonly Point[]): number {
  return Math.min(...polygon.map((a, i) => {
    const b = polygon[(i + 1) % polygon.length] ?? a
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = dx * dx + dy * dy
    const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
  }))
}

// 底图把地名印在片区中部，标牌因此插在上沿 15% 以内、离边最远的位置，两者不相压。
export function zoneSpot(polygon: readonly Point[], picture: Size): ZoneSpot {
  const xs = polygon.map(p => p.x)
  const ys = polygon.map(p => p.y)
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const columns = 24
  let pin = { x: (left + right) / 2, y: top }
  let far = -1
  for (let i = 1; i < columns; i++) for (const share of [0.05, 0.1, 0.15]) {
    const p = { x: left + (right - left) * i / columns, y: top + (bottom - top) * share }
    if (!inside(p, polygon)) continue
    const distance = edgeDistance(p, polygon)
    if (distance > far) { far = distance; pin = p }
  }
  const { width, height } = picture
  return { pin: { x: pin.x / width, y: pin.y / height }, left: left / width, right: right / width, top: top / height, bottom: bottom / height }
}
