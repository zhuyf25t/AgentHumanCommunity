export function bubbleLines(text: string): readonly string[] {
  const chars = Array.from(text.trim().replace(/\s+/gu, ' '))
  if (!chars.length) return []
  const first = chars.slice(0, 14).join('')
  if (chars.length <= 14) return [first]
  return [first, chars.length > 28 ? chars.slice(14, 27).join('') + '…' : chars.slice(14).join('')]
}

export function bubbleMs(text: string): number {
  return Math.min(9000, 4000 + 120 * Array.from(text).length)
}

export function bubbleLeft(
  x: number, top: number, bottom: number, width: number, clearance: number,
  people: readonly DOMRectReadOnly[], labels: readonly DOMRectReadOnly[], viewportWidth: number
): number {
  const center = x - width / 2
  const choices = [center, x + clearance, x - clearance - width]
    .filter(left => left >= 0 && left + width <= viewportWidth)
  const hits = (left: number, rect: DOMRectReadOnly) =>
    Math.max(rect.left, left) < Math.min(rect.right, left + width) &&
    Math.max(rect.top, top) < Math.min(rect.bottom, bottom)
  const clear = choices.filter(left => !people.some(rect => hits(left, rect)))
  return clear.find(left => !labels.some(rect => hits(left, rect))) ?? clear[0] ??
    Math.max(0, Math.min(viewportWidth - width, center))
}

export function tailBase(x: number, left: number, width: number, inset: number): number {
  const padding = Math.max(0, Math.min(width / 2, inset))
  return Math.min(left + width - padding, Math.max(left + padding, x))
}

/** Keep a short name near its owner. Shift a long adjacent name before trying another row. */
export function nameCenter(
  anchor: number, y: number, width: number, height: number, viewWidth: number,
  labels: readonly DOMRectReadOnly[], below: boolean
): { x: number; y: number } {
  const gap = height / 5
  const half = width / 2
  const clamp = (x: number) => Math.max(half, Math.min(viewWidth - half, x))
  const x = clamp(anchor)
  for (let i = 0; i <= 3; i++) {
    const row = y + (below ? i : -i) * (height + gap)
    const near = labels.filter(label => label.top < row + height / 2 + gap / 2 &&
      label.bottom > row - height / 2 - gap / 2)
    const fits = (cx: number) => near.every(label =>
      cx + half <= label.left - gap || cx - half >= label.right + gap)
    if (fits(x)) return {x, y: row}
    let best: number | undefined
    for (const label of near) {
      for (const candidate of [label.left - gap - half, label.right + gap + half]) {
        if (candidate < half || candidate > viewWidth - half ||
            Math.abs(candidate - x) > Math.min(half, height) ||
            (best !== undefined && Math.abs(candidate - x) >= Math.abs(best - x))) continue
        if (fits(candidate)) best = candidate
      }
    }
    if (best !== undefined) return {x: best, y: row}
  }
  return {x, y}
}
