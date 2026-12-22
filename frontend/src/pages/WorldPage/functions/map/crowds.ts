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

// 没有指得出方向的人群时该说什么。统计里包含自己，只剩自己时别说成「人群就在附近」。
export function crowdNote(crowds: readonly Crowd[], you: Tile | null, invisible: boolean): string {
  const others = crowds.reduce((sum, crowd) => sum + crowd.count, 0) - (invisible ? 0 : 1)
  return others <= 0 ? '这里暂时只有你' : you ? '人群就在附近' : '正在确认位置'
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
