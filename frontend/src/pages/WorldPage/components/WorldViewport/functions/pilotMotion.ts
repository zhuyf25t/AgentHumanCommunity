import { interpolate } from '../../../functions/control/pilot'
import type { Pos } from '../../../objects/map/Pos'
import type { WorldFrame } from '../objects/WorldFrame'

export type PilotMotion = Readonly<{
  from: Pos
  to: Pos
  via?: Pos
  start: number
  duration: number
}>

const distance = (a: Pos, b: Pos) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

export function pilotPosition(path: PilotMotion, now: number): Pos {
  const { from, to, via, start, duration } = path
  if (!duration || now >= start + duration) return to
  if (now <= start) return from
  const t = (now - start) / duration
  if (!via) return interpolate(from, to, t)
  const corner = distance(from, via) / (distance(from, via) + distance(via, to))
  return t < corner ? interpolate(from, via, t / corner) : interpolate(via, to, (t - corner) / (1 - corner))
}

export function followPilot(
  previous: PilotMotion | null, painted: Pos | null,
  { center, motion, stepMs }: Pick<WorldFrame, 'center' | 'motion' | 'stepMs'>, now: number
): PilotMotion {
  const still = (at: Pos) => ({ from: at, to: at, start: now, duration: 0 })
  if (!previous || !motion) return still(center)
  if (motion === 'hold') return still(painted ?? pilotPosition(previous, now))
  // 同一落点的回执、名片或聊天更新不能重新计时，也不能把尚未走完的一步提前画完。
  if (distance(previous.to, center) === 0) return previous
  if (motion === 'snap') return still(center)
  const from = pilotPosition(previous, now)
  if (motion === 'correct') {
    if (distance(from, center) > 1 || (from.x !== center.x && from.y !== center.y)) return still(center)
    return { from, to: center, start: now, duration: Math.min(120, stepMs / 2) }
  }
  if (distance(previous.to, center) !== 1) return still(center)
  // 服务端连发相邻格时，拐弯须经过上一格的中心，不能从墙角斜穿。
  if (from.x !== center.x && from.y !== center.y) {
    const via = previous.to
    if (from.x !== via.x && from.y !== via.y) return still(center)
    return { from, via, to: center, start: now, duration: stepMs }
  }
  return { from, to: center, start: now, duration: stepMs }
}
