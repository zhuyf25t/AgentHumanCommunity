import type { Crowd } from '../../../../apis/community/objects/Crowd'
import { TileSchema, type Tile } from '../../../../apis/world/objects/Tile'

export function crowdDotPx(count: number): number {
  return count >= 5 ? 11 : count >= 2 ? 8 : 6
}

type Direction = Readonly<{ crowd: Crowd; distance: number; angle: number }>

export function nearestCrowd(crowds: readonly Crowd[], you: Tile | null): Direction | null {
  if (!you) return null
  let nearest: Direction | null = null
  for (const crowd of crowds) {
    const dx = crowd.center.x - you.x
    const dy = crowd.center.y - you.y
    const distance = Math.round(Math.hypot(dx, dy))
    if (distance < 8 || (nearest && distance >= nearest.distance)) continue
    nearest = { crowd, distance, angle: Math.atan2(dy, dx) * 180 / Math.PI }
  }
  return nearest
}

// 服务端按 8×8 的方格统计，没隐身时也算上本人。
const CELL = 8
const cellOf = ({ x, y }: Tile) => Math.floor(x / CELL) + ',' + Math.floor(y / CELL)

/** 去掉本人，只留别人：地图上的数字说的是「那边有几个人」。`me` 是统计那一刻自己站的格子。 */
export function othersIn(crowds: readonly Crowd[], me: Tile | null, invisible: boolean): Crowd[] {
  if (invisible) return [...crowds]
  if (crowds.reduce((sum, crowd) => sum + crowd.count, 0) <= 1) return []
  if (!me) return [...crowds]
  const mine = cellOf(me)
  return crowds.flatMap(crowd => cellOf(crowd.center) !== mine ? [crowd]
    : crowd.count > 1 ? [{ ...crowd, count: crowd.count - 1 }] : [])
}

// 没有指得出方向的人群时该说什么。
export function crowdNote(others: readonly Crowd[], you: Tile | null): string {
  return !others.length ? '这里暂时只有你' : you ? '人群就在附近' : '正在确认位置'
}

// 落脚点只是选点建议，不能代表某个人的实际位置。
export function landingNear(center: Tile, canStand: (tile: Tile) => boolean): Tile | null {
  for (const r of [2, 3, 4]) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue
        const tile = TileSchema.safeParse({ x: center.x + dx, y: center.y + dy })
        if (tile.success && canStand(tile.data)) return tile.data
      }
    }
  }
  return canStand(center) ? center : null
}
