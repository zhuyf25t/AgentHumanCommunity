import { expect, it } from 'vitest'
import { followPilot, pilotPosition } from '@/pages/WorldPage/components/WorldViewport/functions/pilotMotion'
import type { PilotTarget } from '@/pages/WorldPage/objects/map/PilotTarget'

const target = (x: number, y: number, motion: PilotTarget['motion'] = 'walk') =>
  ({ center: { x, y }, motion, stepMs: 250 })
const start = followPilot(null, null, target(5.5, 5.5, 'snap'), 0)
const east = followPilot(start, null, target(6.5, 5.5), 100)

it('同一落点收到回执不打断走路，帧率变化也能在同一时刻落地', () => {
  const confirmed = followPilot(east, null, target(6.5, 5.5, 'correct'), 225)
  expect(confirmed).toBe(east)
  expect(pilotPosition(confirmed, 95)).toEqual(start.to)
  expect(pilotPosition(confirmed, 225)).toEqual({ x: 6, y: 5.5 })
  expect(pilotPosition(confirmed, 350)).toEqual(east.to)
  expect(pilotPosition(confirmed, 980)).toEqual(east.to)
})

it('急停锁住最后绘制的位置，收到拒绝后短距离平滑回到确认格', () => {
  const painted = pilotPosition(east, 225)
  const frozen = followPilot(east, painted, target(5.5, 5.5, 'hold'), 240)
  expect(pilotPosition(frozen, 450)).toEqual(painted)
  const corrected = followPilot(frozen, painted, target(5.5, 5.5, 'correct'), 450)
  expect(pilotPosition(corrected, 450)).toEqual(painted)
  expect(pilotPosition(corrected, 510)).toEqual({ x: 5.75, y: 5.5 })
  expect(pilotPosition(corrected, 570)).toEqual(start.to)
})

it('连续拐弯沿格线走，传送和大幅纠偏直接对齐', () => {
  const turn = followPilot(east, null, target(6.5, 6.5), 225)
  expect(pilotPosition(turn, 225)).toEqual({ x: 6, y: 5.5 })
  expect(pilotPosition(turn, 275)).toEqual({ x: 6.3, y: 5.5 })
  expect(pilotPosition(turn, 350)).toEqual({ x: 6.5, y: 5.75 })
  expect(pilotPosition(turn, 475)).toEqual(turn.to)
  const jump = followPilot(turn, null, target(7.5, 6.5, 'snap'), 375)
  expect(pilotPosition(jump, 375)).toEqual(jump.to)
  const far = followPilot(east, null, target(20.5, 5.5, 'correct'), 300)
  expect(pilotPosition(far, 300)).toEqual(far.to)
})
