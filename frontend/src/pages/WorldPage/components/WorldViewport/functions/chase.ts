import type { Tile } from '../../../../../apis/world/objects/Tile'
import { tileCenter } from '../../../functions/map/camera'
import type { Chase } from '../objects/Chase'

export function followTarget(previous: Chase | null, tile: Tile, now: number, stepMs: number): Chase {
  const to = tileCenter(tile)
  if (!previous) return { pos: to, to, at: now, movingSince: null }
  if (previous.to.x === to.x && previous.to.y === to.y) return previous
  const { pos, at, movingSince } = advance(previous, now, stepMs)
  const distance = Math.abs(to.x - pos.x) + Math.abs(to.y - pos.y)
  if (distance === 0 || distance > 3) return { pos: to, to, at, movingSince: null }
  return { pos, to, at, movingSince: movingSince ?? at }
}

export function advance(chase: Chase, now: number, stepMs: number): Chase {
  if (now <= chase.at) return chase
  const { to, movingSince } = chase
  const arrived = { pos: to, to, at: now, movingSince: null }
  if (movingSince === null || stepMs <= 0) return arrived
  let { x, y } = chase.pos
  for (let remaining = now - chase.at; remaining > 0; remaining -= 16) {
    const d = Math.hypot(to.x - x, to.y - y)
    const speed = Math.min(3, Math.max(0.6, 1 + 0.4 * (d - 0.75)))
    const movement = speed * Math.min(16, remaining) / stepMs
    if (movement >= d) return arrived
    x += (to.x - x) * movement / d
    y += (to.y - y) * movement / d
  }
  return { pos: { x, y }, at: now, to, movingSince }
}

export function walkFrame(movingSince: number | null, now: number, stepMs: number): 0 | 1 | 2 {
  if (movingSince === null || stepMs <= 0) return 0
  return Math.floor(Math.max(0, now - movingSince) / (stepMs / 2)) % 2 === 0 ? 1 : 2
}
