import type { Sky } from '../objects/Sky'

type Key = readonly [number, number, number, number, number, number, Sky['label']]
const midnight: Key = [0, 10, 16, 46, 0.46, 1, '深夜']
const keys: readonly Key[] = [
  [4.5, 10, 16, 46, 0.46, 1, '深夜'],
  [6, 255, 150, 90, 0.16, 0.3, '清晨'],
  [7.5, 255, 214, 160, 0, 0, '上午'],
  [12, 255, 240, 210, 0, 0, '中午'],
  [16.5, 255, 214, 160, 0, 0, '下午'],
  [18, 242, 110, 70, 0.18, 0.2, '傍晚'],
  [19.5, 40, 36, 96, 0.32, 0.8, '入夜'],
  [21.5, 10, 16, 46, 0.42, 1, '夜晚'],
  [24, 10, 16, 46, 0.46, 1, '深夜']
]

export function clockHour(now: Date, search: string, automated: boolean): number {
  const fixed = new URLSearchParams(search).get('hour')?.trim()
  if (fixed && Number.isFinite(Number(fixed))) return Number(fixed)
  return automated ? 12 : now.getHours() + now.getMinutes() / 60
}

export function skyAt(hour: number): Sky {
  const h = ((hour % 24) + 24) % 24
  let a = midnight
  for (const b of keys) {
    if (h <= b[0]) {
      const t = (h - a[0]) / (b[0] - a[0])
      const mix = (x: number, y: number) => x + (y - x) * t
      return {
        r: Math.round(mix(a[1], b[1])), g: Math.round(mix(a[2], b[2])), b: Math.round(mix(a[3], b[3])),
        a: Number(mix(a[4], b[4]).toFixed(3)), lamp: Number(mix(a[5], b[5]).toFixed(3)),
        label: t < 0.5 ? a[6] : b[6]
      }
    }
    a = b
  }
  throw new RangeError('无效时刻')
}
