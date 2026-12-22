// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeaveWorldAPI } from '@/apis/world/campus/LeaveWorldAPI'
import { UsePortalAPI } from '@/apis/world/campus/UsePortalAPI'
import { TeleportAPI } from '@/apis/world/movement/TeleportAPI'
import { AgentGateSchema } from '@/apis/world/objects/control/AgentGate'
import { MpSchema } from '@/apis/world/objects/avatars/Mp'
import type { SelfStatus } from '@/apis/world/objects/avatars/SelfStatus'
import { WalkSeqSchema } from '@/apis/world/objects/movement/WalkSeq'
import { getSessionSnap, setSession } from '@/app/session/sessionStore'
import { getLiveWorldSnap, resetLiveWorld, useLiveWorld } from '@/features/world/stores/liveWorldStore'
import { getMpLedgerSnap, recordSpend } from '@/features/world/stores/mpStore'
import { getWorldInfoSnap } from '@/features/world/stores/worldStore'
import { estimateMp } from '@/pages/WorldPage/functions/control/estimateMp'
import { interpolate, replayPending } from '@/pages/WorldPage/functions/control/pilot'
import { teleportCost, teleportPreview } from '@/pages/WorldPage/functions/control/teleport'
import { worldControl } from '@/pages/WorldPage/functions/control/worldControl'
import { worldKey } from '@/pages/WorldPage/functions/control/worldKeys'
import { doorstep } from '@/pages/WorldPage/functions/map/doorstep'
import { visibleTiles } from '@/pages/WorldPage/functions/map/vision'
import { tileCenter } from '@/pages/WorldPage/functions/map/camera'
import { useMpEstimate } from '@/pages/WorldPage/hooks/control/useMpEstimate'
import { usePilotMovement } from '@/pages/WorldPage/hooks/control/usePilotMovement'
import { usePortal } from '@/pages/WorldPage/hooks/travel/usePortal'
import { useTeleport } from '@/pages/WorldPage/hooks/travel/useTeleport'
import { selectTravel, useTravel } from '@/pages/WorldPage/hooks/travel/useTravel'
import type { BigMapState } from '@/pages/WorldPage/objects/BigMapState'
import type { PendingStep } from '@/pages/WorldPage/objects/PendingStep'
import type { Outcome } from '@/platform/http/Outcome'
import { connect, gate, grid, nextLease, nextRevision, revision, room, rules, self, signIn, tile } from './worldFixtures'

const seq = (n: number) => WalkSeqSchema.parse(n)
const mp = (n: number) => MpSchema.parse(n)
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
function key(type: 'keydown' | 'keyup', code: string, options: KeyboardEventInit = {}) {
  act(() => { window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...options })) })
}
const down = (code = 'KeyD') => key('keydown', code)
const up = (code = 'KeyD') => key('keyup', code)

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-04-08T12:00:00Z')) })
afterEach(() => {
  cleanup()
  resetLiveWorld()
  setSession({ kind: 'anonymous' })
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('从确认格重放冻结队列，停步、结算、同序号退回都只改变画面', () => {
  const queue: readonly PendingStep[] = Object.freeze([
    { input: { seq: seq(12), direction: 'E' }, sentAtMs: 250 },
    { input: { seq: seq(13), direction: 'S' }, sentAtMs: 500 }
  ] satisfies PendingStep[])
  const start = tile(5, 5)
  const replay = replayPending(start, seq(11), queue, null, () => true)
  expect(replay.from).toEqual(tile(6, 5))
  expect(replay.to).toEqual(tile(6, 6))
  expect(interpolate(tileCenter(replay.from), tileCenter(replay.to), 0.5)).toEqual({ x: 6.5, y: 6 })
  expect(interpolate(replay.from, replay.to, 3)).toEqual(replay.to)
  expect(replayPending(start, null, queue, null, t => t.x === 5).to).toEqual(tile(5, 6))
  expect(replayPending(start, seq(12), queue, seq(14), () => true)).toMatchObject({
    from: start, to: start, stopSeq: seq(14), remaining: [queue[1]], startedAtMs: null
  })
  expect(replayPending(start, seq(14), queue, seq(14), () => true)).toMatchObject({
    from: start, to: start, stopSeq: null, remaining: []
  })
  expect(queue).toHaveLength(2)
})

describe('键盘意图和主控时限', () => {
  it('短按只发一步，长按转向后一拍生效，确认积压时松键仍可急停', () => {
    const { sender, frames, frame } = connect()
    const { result } = renderHook(() => usePilotMovement(grid, rules, true, false, sender))
    down()
    advance(80)
    up()
    expect(frames).toHaveLength(1)
    advance(300)
    expect(result.current?.center).toEqual({ x: 6.5, y: 5.5 })
    act(() => frame({ kind: 'Status', self, revision, resolvedThrough: seq(1) }))
    expect(result.current).toEqual({ center: { x: 5.5, y: 5.5 }, motion: 'correct' })
    down()
    key('keydown', 'KeyD', { repeat: true })
    advance(80)
    down('ArrowDown')
    up()
    advance(300)
    up('ArrowDown')
    expect(frames).toMatchObject([
      { kind: 'Walk', input: { direction: 'E', seq: 1 } },
      { kind: 'Walk', input: { direction: 'E', seq: 2 } },
      { kind: 'Walk', input: { direction: 'S', seq: 3 } },
      { kind: 'StopWalk', seq: 4 }
    ])
    down()
    advance(300)
    expect(frames).toHaveLength(4)
  })

  it.each([260, 420])('长按 %i ms 后松键，上一格回执早到或晚到都只走完已发出的步子', release => {
    const { sender, frames, frame } = connect()
    const { result } = renderHook(() => usePilotMovement(grid, rules, true, false, sender))
    function confirm(n: number) {
      const moved = { ...self, avatar: { ...self.avatar, tile: tile(5 + n, 5) } }
      act(() => frame({ kind: 'Status', self: moved, revision, resolvedThrough: seq(n) }))
    }
    down()
    advance(Math.min(release, 310))
    if (release < 310) up()
    advance(Math.max(0, 310 - release))
    confirm(1)
    advance(Math.max(0, release - 310))
    if (release >= 310) up()
    advance(150)
    expect(result.current).toEqual({ center: { x: 7.5, y: 5.5 }, motion: 'walk' })
    confirm(2)
    advance(1000)
    expect(frames.map(f => f.kind)).toEqual(['Walk', 'Walk'])
    expect(result.current?.center).toEqual({ x: 7.5, y: 5.5 })
  })

  it('松键后回执持续积压，半拍后只发一次急停，等待期间不跳回旧格', () => {
    const { sender, frames, frame } = connect()
    const { result } = renderHook(() => usePilotMovement(grid, rules, true, false, sender))
    down()
    advance(260)
    up()
    advance(114)
    expect(frames).toHaveLength(2)
    advance(1)
    expect(frames.at(-1)).toMatchObject({ kind: 'StopWalk', seq: 3 })
    expect(result.current?.motion).toBe('hold')
    act(() => frame({ kind: 'Status', revision, self, resolvedThrough: seq(3) }))
    expect(result.current?.motion).toBe('correct')
    advance(500)
    expect(frames).toHaveLength(3)
  })

  it('再次按键会取消旧的积压检查，Esc 仍能急停，超时解除画面冻结但不放行未确认的输入', () => {
    const { sender, frames } = connect()
    const { result } = renderHook(() => usePilotMovement(grid, rules, true, false, sender))
    down()
    advance(260)
    up()
    down('KeyS')
    advance(120)
    expect(frames).toHaveLength(2)
    down('Escape')
    expect(result.current?.motion).toBe('hold')
    advance(500)
    expect(result.current?.motion).toBe('correct')
    down()
    advance(500)
    expect(frames.map(f => f.kind)).toEqual(['Walk', 'Walk', 'StopWalk'])
  })

  it('没有确认时最多四步，遮罩和失焦合并停步，收起后不复用旧键', () => {
    const { sender, frames, frame } = connect()
    const { rerender } = renderHook((paused: boolean) => usePilotMovement(grid, rules, true, paused, sender),
      { initialProps: false })
    down()
    advance(2500)
    expect(frames).toHaveLength(4)
    rerender(true)
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(frames.at(-1)).toEqual({ kind: 'StopWalk', seq: 5, revision })
    rerender(false)
    act(() => frame({ kind: 'Status', revision, self, resolvedThrough: seq(5) }))
    advance(500)
    expect(frames).toHaveLength(5)
    down()
    expect(frames.at(-1)).toMatchObject({ kind: 'Walk', input: { seq: 6 } })
  })

  it('输入法、编辑器、系统快捷键和失败发送不产生预测', () => {
    const { sender, frames, send } = connect()
    const { result } = renderHook(() => usePilotMovement(grid, rules, true, false, sender))
    const input = document.createElement('input')
    document.body.append(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }))
    key('keydown', 'KeyD', { ctrlKey: true })
    key('keydown', 'KeyD', { isComposing: true })
    expect(send).not.toHaveBeenCalled()
    expect(worldKey(new KeyboardEvent('keydown', { code: 'KeyM' }))).toBe('map')
    expect(worldKey(new KeyboardEvent('keydown', { code: 'Space' }))).toBeNull()
    input.remove()
    send.mockReturnValueOnce(false)
    down()
    advance(600)
    expect(frames).toEqual([])
    expect(result.current?.center).toEqual({ x: 5.5, y: 5.5 })
  })

  it('临时控制恰到时限即停止，续期后须重新按键', () => {
    const deadline = Date.now() + 250
    const temporary = (ms: number) => AgentGateSchema.parse({
      ...gate, presence: { ...gate.presence, delegation: 'Agent', manualUntil: new Date(ms).toISOString() }
    })
    const { frame, frames, sender } = connect(temporary(deadline))
    const live = getLiveWorldSnap()
    expect([deadline - 1, deadline, deadline + 1].map(now => worldControl(live, now).canMove)).toEqual([true, false, false])
    renderHook(() => usePilotMovement(grid, rules, true, false, sender))
    down()
    advance(260)
    act(() => frame({ kind: 'GateChanged', gate: temporary(deadline + 5000) }))
    advance(1000)
    expect(frames).toHaveLength(1)
    up()
    down()
    act(() => frame({ kind: 'RoleChanged', role: 'Occupied' }))
    advance(1000)
    expect(frames).toHaveLength(2)
  })
})

it('MP 恢复不得提前积攒，实时估算和穿越都保留小数', () => {
  connect()
  const ledger = { base: mp(100), asOfMs: 0, spends: [{ cost: mp(15), sentAtMs: 10_000 }] }
  expect(estimateMp(ledger, 10_000, rules)).toBe(85)
  expect(estimateMp(ledger, 12_500, rules)).toBe(95)
  const { result } = renderHook(() => useMpEstimate(rules))
  expect(result.current).toBe(98)
  advance(500)
  expect(result.current).toBe(100)
  act(() => recordSpend(mp(15), Date.now()))
  expect(result.current).toBe(85)
  expect(teleportCost(tile(0, 0), tile(30, 40), rules)).toBe(25)
  const control = worldControl(getLiveWorldSnap(), Date.now())
  expect(teleportPreview(control, grid, tile(8, 9), mp(20.49), rules)).toMatchObject({ cost: 20.5, reason: expect.any(String) })
  expect(teleportPreview(control, grid, tile(8, 9), mp(20.5), rules).reason).toBeNull()
  expect(teleportPreview(control, grid, tile(4, 5), mp(99), rules).reason).toBeTruthy()
})

function deferred() {
  let finish: (result: Outcome<SelfStatus>) => void = () => { throw new Error('缺少待处理请求') }
  const result = new Promise<Outcome<SelfStatus>>(resolve => { finish = resolve })
  return { result, finish }
}
function travelView() {
  const travel = useTravel()
  const live = useLiveWorld()
  const portal = usePortal(grid, live, false, travel)
  return { travel, portal }
}
const door = tile(4, 5)
const ok = { kind: 'succeeded', result: self } satisfies Outcome<SelfStatus>
const expired = { kind: 'failed', failure: { kind: 'command', error: { kind: 'Unauthenticated' } } } satisfies Outcome<SelfStatus>

describe('同页转场锁与响应归属', () => {
  it('点远处的门先走到门前，中途换版本号仍继续，站到门边才过门且只发一次', async () => {
    const { frame } = connect()
    const far = { ...self, avatar: { ...self.avatar, tile: tile(8, 5) } }
    act(() => frame({ kind: 'Status', revision, self: far }))
    const call = vi.spyOn(UsePortalAPI.prototype, 'send').mockResolvedValue(ok)
    const { result } = renderHook(travelView)
    let stand: unknown
    act(() => { stand = result.current.portal.open(door) })
    expect(stand).toEqual(tile(5, 5))
    expect(result.current.portal.notice).toContain('正在走到门前')
    expect(result.current.portal.problem).toBe(false)
    act(() => frame({ kind: 'GateChanged', gate: { ...gate, presence: { ...gate.presence, revision: nextRevision } } }))
    act(() => frame({ kind: 'Status', revision: nextRevision, self: { ...far, avatar: { ...far.avatar, tile: tile(6, 5) } } }))
    expect(call).not.toHaveBeenCalled()
    await act(async () => frame({ kind: 'Status', revision: nextRevision, self }))
    expect(call).toHaveBeenCalledTimes(1)
    await act(async () => frame({ kind: 'Status', revision: nextRevision, self }))
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('走向门的途中改做别的事，到了门边也不会过门', async () => {
    const { frame } = connect()
    act(() => frame({ kind: 'Status', revision, self: { ...self, avatar: { ...self.avatar, tile: tile(8, 5) } } }))
    const call = vi.spyOn(UsePortalAPI.prototype, 'send').mockResolvedValue(ok)
    const { result } = renderHook(travelView)
    act(() => { result.current.portal.open(door) })
    act(() => result.current.portal.cancel())
    await act(async () => frame({ kind: 'Status', revision, self }))
    expect(call).not.toHaveBeenCalled()
  })

  it('在门边朝门走就是过门，不发送走不动的步子。没有门的方向照常走', () => {
    const { sender, frames } = connect()
    const doors = { open: vi.fn(() => null), cancel: vi.fn() }
    renderHook(() => usePilotMovement(grid, rules, true, false, sender, doors))
    down('KeyA')
    advance(1200)
    expect(doors.open).toHaveBeenCalledTimes(1)
    expect(doors.open).toHaveBeenCalledWith(door)
    expect(frames).toEqual([])
    up('KeyA')
    down('KeyD')
    expect(frames).toMatchObject([{ kind: 'Walk', input: { direction: 'E' } }])
    expect(doors.cancel).toHaveBeenCalledTimes(2)
  })

  it('门前格避开别人和障碍，被围住时不给出落点', () => {
    const from = tile(8, 5)
    const visible = visibleTiles(grid, from, rules.visionRadius)
    const at = (x: number, y: number) => y * grid.width + x
    expect(doorstep(grid, from, door, visible, new Set())).toEqual(tile(5, 5))
    expect(doorstep(grid, from, door, visible, new Set([at(5, 5)]))).not.toEqual(tile(5, 5))
    expect(doorstep(grid, from, door, visible, new Set([at(5, 5), at(3, 5), at(4, 4), at(4, 6)]))).toBeNull()
    const cells = grid.cells.map((cell, i) =>
      [at(7, 5), at(9, 5), at(8, 4), at(8, 6)].includes(i) ? 'OpaqueBarrier' as const : cell)
    expect(doorstep({ ...grid, cells }, from, door, visible, new Set())).toBeNull()
  })

  it('不相邻的门不会直接发包，在门边点门才过门。双击、同时退区与旧授权回包不释放锁', async () => {
    const { frame } = connect()
    const first = deferred()
    const second = deferred()
    const portal = vi.spyOn(UsePortalAPI.prototype, 'send').mockReturnValueOnce(first.result).mockReturnValueOnce(second.result)
    const leave = vi.spyOn(LeaveWorldAPI.prototype, 'send')
    const { result } = renderHook(travelView)
    act(() => { result.current.portal.open(tile(9, 9)); result.current.portal.confirm(tile(4, 4)) })
    expect(portal).not.toHaveBeenCalled()
    const selection = selectTravel(getLiveWorldSnap(), { kind: 'leave' })
    if (!selection) throw new Error('缺少有效主控')
    act(() => {
      result.current.portal.open(door)
      result.current.portal.open(door)
      void result.current.travel.submit(selection, () => true)
    })
    expect(portal).toHaveBeenCalledTimes(1)
    expect(leave).not.toHaveBeenCalled()
    act(() => {
      frame({ kind: 'RoleChanged', role: 'Occupied' })
      frame({ kind: 'RoleChanged', role: 'Pilot', lease: nextLease })
      frame({ kind: 'Status', self, revision })
    })
    expect(result.current.travel.state.kind).toBe('idle')
    act(() => result.current.portal.confirm(door))
    expect(portal).toHaveBeenCalledTimes(2)
    await act(async () => first.finish({ kind: 'failed', failure: { kind: 'command', error: { kind: 'Forbidden', reason: 'pilot' } } }))
    expect(result.current.travel.state.kind).toBe('submitting')
    expect(getLiveWorldSnap().lease).toBe(nextLease)
    await act(async () => second.finish(ok))
    expect(result.current.travel.state.kind).toBe('awaitingWorld')
    act(() => frame({ kind: 'GateChanged', gate: { ...gate, presence: { ...gate.presence, revision: nextRevision, scene: room } } }))
    expect(result.current.travel.state.kind).toBe('idle')
    expect(result.current.portal.choices).toEqual([])
    expect(getLiveWorldSnap().self).toBeNull()
  })

  it('无落点时保留场景，可以主动重试。迟到成功不会回滚权威位置', async () => {
    const { frame } = connect()
    const later = deferred()
    const call = vi.spyOn(UsePortalAPI.prototype, 'send')
      .mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'command', error: { kind: 'Conflict', reason: 'noFreeLanding' } } })
      .mockReturnValueOnce(later.result)
    const { result } = renderHook(travelView)
    await act(async () => { result.current.portal.confirm(door) })
    expect(result.current.portal.notice).toContain('没有空位')
    expect(result.current.portal.problem).toBe(true)
    expect(getLiveWorldSnap().self).toEqual(self)
    act(() => result.current.portal.confirm(door))
    expect(call).toHaveBeenCalledTimes(2)
    act(() => frame({ kind: 'GateChanged', gate: { ...gate, presence: { ...gate.presence, scene: room, revision: nextRevision } } }))
    await act(async () => later.finish(ok))
    expect(result.current.travel.state.kind).toBe('idle')
    expect(getLiveWorldSnap().self).toBeNull()
  })

  it.each([true, false])('401 只让原会话失效，期间重新登录 = %s', async renewed => {
    connect()
    const response = deferred()
    vi.spyOn(UsePortalAPI.prototype, 'send').mockReturnValueOnce(response.result)
    const { result } = renderHook(travelView)
    act(() => result.current.portal.confirm(door))
    if (renewed) act(() => signIn())
    await act(async () => response.finish(expired))
    expect(getSessionSnap().kind).toBe(renewed ? 'signedIn' : 'anonymous')
  })

  it('等待推送超时只重连，不自动重发', async () => {
    const { reconnect } = connect()
    const call = vi.spyOn(UsePortalAPI.prototype, 'send').mockResolvedValueOnce(ok)
    const { result } = renderHook(travelView)
    await act(async () => result.current.portal.confirm(door))
    advance(10_000)
    expect(reconnect).toHaveBeenCalledOnce()
    expect(call).toHaveBeenCalledOnce()
    expect(result.current.travel.state.kind).toBe('idle')
  })

  it('关图后原按钮无效，重新打开仍受锁约束，余额拒绝不覆盖新 Status', async () => {
    const { frame } = connect()
    const response = deferred()
    const call = vi.spyOn(TeleportAPI.prototype, 'send').mockReturnValueOnce(response.result)
    const close = vi.fn()
    const opened: BigMapState = { kind: 'open', zoom: 1, selected: tile(7, 7) }
    const { result, rerender } = renderHook<ReturnType<typeof useTeleport>, BigMapState>(map => {
      const travel = useTravel()
      return useTeleport(grid, getWorldInfoSnap()?.rules ?? null, map, mp(98), close, travel)
    }, { initialProps: opened })
    const stale = result.current.confirm
    rerender({ kind: 'closed' })
    act(() => stale())
    expect(call).not.toHaveBeenCalled()
    rerender(opened)
    advance(1)
    act(() => result.current.confirm())
    rerender({ kind: 'closed' })
    rerender(opened)
    act(() => result.current.confirm())
    expect(call).toHaveBeenCalledOnce()
    advance(1)
    act(() => frame({ kind: 'Status', revision, self: { ...self, mp: mp(83) } }))
    await act(async () => response.finish({
      kind: 'failed', failure: { kind: 'command', error: { kind: 'NotEnoughMp', required: mp(21), current: mp(14) } }
    }))
    expect(getMpLedgerSnap()?.base).toBe(83)
    expect(close).not.toHaveBeenCalled()
  })
})
