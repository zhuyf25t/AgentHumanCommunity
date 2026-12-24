type Point = { readonly x: number; readonly y: number }
type Size = { readonly width: number; readonly height: number }

export const CARD_WIDTH = 256
// 常态高度用来对中；有拒绝原因或错误时更高，靠下边界按上限留位。
const CARD_HEIGHT = 152
const CARD_LIMIT = 220
/** 紧凑卡片的高度，用在玩家卡片下面只剩窄窄一条的时候。 */
export const COMPACT_HEIGHT = 120
// 再矮就收窄，插进操作栏左边的空当里；那里可以越过区域下沿。
const SLIM_WIDTH = 192
const SLIM_OVERHANG = 60
// 左上角留给玩家卡片，两档宽度与 PlayerCardHud 一致；再窄就上下排。
const HUD_HEIGHT = 184
// 矮屏上玩家卡片收紧了，下沿离区域顶约 144，含间距。
const SHORT_HUD_HEIGHT = 144
const hudWidth = (area: Size) => area.width < 616 ? 248 : 300
export const WIDE = 536
const GAP = 14
// 地图右上角的「刷新人数」，连同边距。
const REFRESH = { width: 78, height: 46 }

export type ZoneSpot = {
  /** 标牌位置与片区外框，均为占底图宽高的比例。 */
  readonly pin: Point
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}
export type CardPlace = { kind: 'beside'; side: 'left' | 'right'; left: number; top: number; tail: number } | { kind: 'under'; width: number; lowest: number | null } | { kind: 'bottom' }

// 地图尽量居中，只在会压到玩家卡片时右移；窄屏时从顶部排起，把余下的空间留给进入卡片。
export function mapBox(area: Size, picture: Size) {
  const wide = area.width >= WIDE
  const left = wide ? hudWidth(area) : 0
  const ratio = picture.width / picture.height
  const width = Math.max(0, Math.min(area.width - left, area.height * ratio))
  const height = width / ratio
  return { left: Math.max(left, (area.width - width) / 2), top: wide ? (area.height - height) / 2 : 0, width, height }
}

// 卡片会压住几处别的内容：刷新按钮、其他片区的标牌和地名。地名印在底图里，位置大致在片区中部。
function covered(box: ReturnType<typeof mapBox>, left: number, top: number, others: readonly ZoneSpot[]): number {
  const hits = (x: number, y: number, w: number, h: number) =>
    x + w > left && x - w < left + CARD_WIDTH && y + h > top && y - h < top + CARD_HEIGHT
  return others.reduce((sum, spot) => {
    const height = (spot.bottom - spot.top) * box.height
    const name = hits(box.left + (spot.left + spot.right) / 2 * box.width,
      box.top + (spot.top + spot.bottom) / 2 * box.height, 30, 8 + height / 5)
    const pin = hits(box.left + spot.pin.x * box.width, box.top + spot.pin.y * box.height, 18, 12)
    return sum + Number(name) + Number(pin)
  }, Number(hits(box.left + box.width - REFRESH.width / 2, box.top + REFRESH.height / 2, REFRESH.width / 2, REFRESH.height / 2)))
}

// 卡片贴在片区侧面，不遮住选中的那一块，并尽量让开其他开放片区；同样合适时优先右侧、对中。窄屏改为停在底部。
// 哪边都躲不开玩家卡片时，换成紧凑的一张，停到它正下方。
export function cardPlace(area: Size, box: ReturnType<typeof mapBox>, zone: ZoneSpot, others: readonly ZoneSpot[] = []): CardPlace {
  if (area.width < WIDE) return { kind: 'bottom' }
  const right = box.left + zone.right * box.width + GAP
  const left = box.left + zone.left * box.width - GAP - CARD_WIDTH
  const fits = right + CARD_WIDTH <= area.width
  const sides = [...(fits ? [{ side: 'right' as const, left: right, cost: 0 }] : []),
    ...(!fits || left >= 0 ? [{ side: 'left' as const, left: Math.max(0, left), cost: 0 }] : [])]
  const middle = box.top + (zone.top + zone.bottom) / 2 * box.height
  const lowest = Math.max(0, area.height - CARD_LIMIT)
  // 矮屏上左侧躲不开玩家卡片。地图右边有空地时，宁可离片区远一点，停到图外去。
  const outside = Math.min(box.left + box.width + GAP, area.width - CARD_WIDTH)
  if (lowest < HUD_HEIGHT && outside > right) sides.push({ side: 'right', left: outside, cost: 1.5 })
  let best: CardPlace = { kind: 'bottom' }
  let hidesHud = false
  let least = Infinity
  for (const at of sides) for (const shift of [0, 12, -12, 24, -24, 36, -36, 44, -44]) {
    const top = Math.min(lowest, Math.max(at.left < hudWidth(area) ? HUD_HEIGHT : 0, middle - CARD_HEIGHT / 2 + shift))
    const onHud = at.left < hudWidth(area) && top < HUD_HEIGHT ? 2 : 0
    const count = at.cost + onHud + covered(box, at.left, top, others)
    if (count >= least) continue
    least = count
    hidesHud = onHud > 0
    best = { kind: 'beside', side: at.side, left: at.left, top, tail: Math.min(CARD_HEIGHT - 20, Math.max(16, middle - top)) }
  }
  const spare = area.height - SHORT_HUD_HEIGHT - COMPACT_HEIGHT
  if (!hidesHud || spare < -SLIM_OVERHANG) return best
  return spare < 0 ? { kind: 'under', width: SLIM_WIDTH, lowest: null }
    : { kind: 'under', width: Math.min(CARD_WIDTH, box.left - 8), lowest: area.height - COMPACT_HEIGHT }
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
