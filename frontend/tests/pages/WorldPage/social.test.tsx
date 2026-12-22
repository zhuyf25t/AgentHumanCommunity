// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GlobalEpochSchema } from '@/apis/community/objects/global/GlobalEpoch'
import { GlobalSeqSchema } from '@/apis/community/objects/global/GlobalLine'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { RelationsSchema } from '@/apis/social/objects/apiTypes/Relations'
import { CircleSchema } from '@/apis/social/objects/circles/Circle'
import { InvitationSchema } from '@/apis/social/objects/invitations/Invitation'
import { AvatarViewSchema } from '@/apis/world/objects/avatars/AvatarView'
import { invitationKey } from '@/features/social/functions/invitation'
import { getSocialSnap, resetSocial, updateSocial } from '@/features/social/socialStore'
import { getLiveWorldSnap, resetLiveWorld, useLiveWorld } from '@/features/world/stores/liveWorldStore'
import { getMpLedgerSnap } from '@/features/world/stores/mpStore'
import { getNearbySnap } from '@/pages/WorldPage/circleStore'
import { CircleDrawDialog } from '@/pages/WorldPage/components/social/CircleDrawDialog'
import { InvitationPrompts } from '@/pages/WorldPage/components/social/InvitationPrompts'
import { ReportForm } from '@/pages/WorldPage/components/social/ReportForm'
import { circleBanner } from '@/pages/WorldPage/functions/social/circleBanner'
import { circleStanding } from '@/pages/WorldPage/functions/social/circleStanding'
import { invitableCircles } from '@/pages/WorldPage/functions/social/invitableCircles'
import { inviteHint } from '@/pages/WorldPage/functions/social/inviteHint'
import { withinReach } from '@/pages/WorldPage/functions/social/withinReach'
import { nearbyPlayers } from '@/pages/WorldPage/functions/social/nearbyPlayers'
import { advancePrompts, promptMode } from '@/pages/WorldPage/functions/social/promptMode'
import { useFadedCircle } from '@/pages/WorldPage/hooks/useFadedCircle'
import { useNearbyCircles } from '@/pages/WorldPage/hooks/useNearbyCircles'
import { canRepel, useRepel } from '@/pages/WorldPage/hooks/useRepel'
import type { PromptState } from '@/pages/WorldPage/objects/PromptState'
import { fixtures } from '../../apis/samples'
import { account, connect, gate, lease, nextLease, nextRevision, revision, room, self, signIn, tile } from './worldFixtures'

const now = Date.parse(fixtures.at)
const target = AccountIdSchema.parse(fixtures.b)
const agent = (n: number, x: number, y: number) => AvatarViewSchema.parse({
  ...fixtures.avatar, accountId: fixtures.id(n), tile: tile(x, y), controller: { kind: 'Agent', hp: 60 }
})
const invitation = (n: number) => InvitationSchema.parse({
  from: fixtures.id(n), to: account.id, subject: { kind: 'Acquaint' },
  expiresAt: new Date(now + 180_000 + n).toISOString()
})
const circle = (n: number, phase: unknown) => CircleSchema.parse({
  ...fixtures.circle, id: fixtures.id(n), creator: fixtures.c, center: tile(0, 0), phase
})
const open = circle(2, { kind: 'Settled', openness: 'Open' })
const closed = circle(1, { kind: 'Settled', openness: 'Closed' })
const relations = RelationsSchema.parse({
  ...fixtures.relations, friends: [], incoming: [], circles: [
    open, closed, circle(3, { kind: 'Proposed', expiresAt: fixtures.expiresAt }),
    circle(4, { kind: 'Forming', deadline: fixtures.expiresAt })
  ]
})
const initial: PromptState = { arrived: new Map(), snoozed: new Set(), head: null }
function delay() {
  let resolve: (result: Response) => void = () => { throw new Error('未初始化测试请求') }
  const promise = new Promise<Response>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  // jsdom 的 AbortSignal 不能传给 Node 原生 Request，使用同一运行时的实现。
  vi.stubGlobal('AbortController', transferableAbortController().constructor)
  vi.useFakeTimers()
  vi.setSystemTime(now)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true }
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.open = false }
  })
  signIn()
})
afterEach(() => {
  cleanup()
  resetLiveWorld()
  resetSocial()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('筛选用未舍入的欧氏距离，排除屏蔽名单后按账号稳定排序', () => {
  const a = agent(3, 4, 0)
  const b = agent(4, 0, 4)
  const rows = nearbyPlayers(tile(0, 0), [b, agent(2, 1, 0), agent(5, 3, 3), a], 4, new Set([target]))
  expect(rows.map(row => row.accountId)).toEqual([a.accountId, b.accountId])
})

it('同心圆按编号选定；仅在场成员有补邀权限，已送达的圈不重复邀请', () => {
  expect(circleBanner(target, tile(4, 0), [open, closed], 4)).toEqual({ circle: closed, kind: 'visitor' })
  expect(circleBanner(target, tile(4, 1), [open], 4)).toBeNull()
  expect(circleBanner(target, tile(4, 0), [open], 4)?.kind).toBe('joinable')
  expect(circleBanner(account.id, tile(4, 0), [open], 4)?.kind).toBe('member')
  expect(invitableCircles(account.id, target, true, relations).map(c => c.phase.kind)).toEqual(['Settled', 'Forming'])
  const pending = InvitationSchema.parse({ from: account.id, to: target, subject: { kind: 'ToCircle', circle: open.id } })
  expect(invitableCircles(account.id, target, true, { ...relations, outgoing: [pending] }).map(c => c.phase.kind)).toEqual(['Forming'])
  expect(invitableCircles(account.id, target, false, relations)).toEqual([])
  expect(invitableCircles(account.id, target, true, { ...relations, blocked: [target] })).toEqual([])
})

it('60 秒仅收起展示开始时的积压，新首条获得完整的 60 秒', () => {
  const a = invitation(2), b = invitation(3), c = invitation(4)
  const both = advancePrompts(initial, [b, a], now)
  expect(promptMode(both, [b, a], now + 4999)).toMatchObject({ kind: 'burst', count: 2 })
  expect(promptMode(both, [b, a], now + 5000)).toEqual({ kind: 'single', invite: a })
  const more = advancePrompts(both, [a, b, c], now + 30_000)
  const next = advancePrompts(more, [a, b, c], now + 60_000)
  expect(next.snoozed).toEqual(new Set([invitationKey(a), invitationKey(b)]))
  expect(next.head).toEqual({ key: invitationKey(c), since: now + 60_000 })
  const cleared = advancePrompts(both, [b], now + 50_000)
  expect(advancePrompts(cleared, [b], now + 109_999).head?.key).toBe(invitationKey(b))
  expect(advancePrompts(cleared, [b], now + 110_000).head).toBeNull()
  expect(initial.arrived.size).toBe(0)
})

it('“稍后”仅收起实收的 20 条提醒，重新挂载仍保留原请求', () => {
  const incoming = Array.from({ length: 20 }, (_, i) => invitation(i + 2))
  updateSocial(s => ({ ...s, relations: { kind: 'ready', data: { ...relations, incoming } } }))
  const view = render(<InvitationPrompts refresh={vi.fn()} />)
  expect(view.getByTestId('invitation-burst').dataset.count).toBe('20')
  fireEvent.click(view.getByTestId('invitation-later'))
  expect(view.queryByTestId('invitation-burst')).toBeNull()
  view.unmount()
  const next = render(<InvitationPrompts refresh={vi.fn()} />)
  expect(next.queryByTestId('invitation-prompt')).toBeNull()
  expect(next.queryByTestId('invitation-burst')).toBeNull()
  expect(getSocialSnap().relations).toMatchObject({ data: { incoming } })
})

it('驱赶要求有效 Pilot、距离合格且目标仍是 Agent', () => {
  const { frame } = connect()
  const other = agent(2, 8, 5)
  const available = () => canRepel(getLiveWorldSnap(), target, 3, now)
  frame({ kind: 'Roster', revision, avatars: [agent(2, 9, 5)] })
  expect(available()).toBe(false)
  frame({ kind: 'Roster', revision, avatars: [other] })
  expect(available()).toBe(true)
  frame({ kind: 'Roster', revision, avatars: [{ ...other, controller: { kind: 'Human' } }] })
  expect(available()).toBe(false)
  frame({ kind: 'RoleChanged', role: 'Monitor' })
  frame({ kind: 'Status', revision, self })
  frame({ kind: 'Roster', revision, avatars: [other] })
  expect(available()).toBe(false)
})

it('驱赶重复点击只发一次，旧授权的 403 不撤销后来颁发的凭证', async () => {
  const { frame, reconnect } = connect()
  const late = delay()
  const requests: Request[] = []
  vi.stubGlobal('fetch', (request: Request) => {
    requests.push(request)
    return late.promise
  })
  const other = agent(2, 6, 5)
  frame({ kind: 'Roster', revision, avatars: [other] })
  const { result } = renderHook(() => useRepel(target, vi.fn(), now))
  act(() => {
    void result.current.repel()
    void result.current.repel()
  })
  expect(requests).toHaveLength(1)
  expect(requests[0]?.headers.get('X-AHC-Pilot')).toBe(lease)
  expect(await requests[0]?.json()).toEqual({ target, expected: revision })
  act(() => {
    frame({ kind: 'RoleChanged', role: 'Monitor' })
    frame({ kind: 'RoleChanged', role: 'Pilot', lease: nextLease })
    frame({ kind: 'Status', revision, self })
    frame({ kind: 'Roster', revision, avatars: [other] })
  })
  await act(async () => {
    late.resolve(Response.json({ kind: 'Forbidden', reason: 'pilot' }, { status: 403 }))
  })
  expect(reconnect).not.toHaveBeenCalled()
  expect(getLiveWorldSnap().lease).toBe(nextLease)
  expect(result.current.enabled).toBe(true)
  expect(result.current.command.kind).toBe('idle')
})

it('移动刷新最小间隔 1 秒，相同坐标换场立即清空旧圈，拒收迟到响应', async () => {
  const { frame, disconnect } = connect()
  const old = delay()
  const network = vi.fn()
    .mockResolvedValueOnce(Response.json([open]))
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(Response.json([{ ...closed, scene: room }]))
  vi.stubGlobal('fetch', network)
  renderHook(() => useNearbyCircles(account.id, useLiveWorld().self?.avatar.tile ?? null))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getNearbySnap()).toEqual([open])
  const move = (x: number) => frame({ kind: 'Status', revision,
    self: { ...self, avatar: { ...self.avatar, tile: tile(x, 5) } } })
  act(() => move(9))
  await act(async () => { await vi.advanceTimersByTimeAsync(500) })
  act(() => move(11))
  await act(async () => { await vi.advanceTimersByTimeAsync(499) })
  expect(network).toHaveBeenCalledTimes(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(network).toHaveBeenCalledTimes(2)
  act(() => {
    frame({ kind: 'GateChanged', gate: { ...gate, presence: { ...gate.presence, scene: room, revision: nextRevision } } })
    frame({ kind: 'Status', revision: nextRevision, self: {
      ...self, avatar: { ...self.avatar, scene: room, tile: tile(11, 5) }
    } })
  })
  expect(getNearbySnap()).toEqual([])
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getNearbySnap().map(c => c.id)).toEqual([closed.id])
  await act(async () => { old.resolve(Response.json([open])) })
  expect(getNearbySnap().map(c => c.scene)).toEqual([room])
  act(disconnect)
  expect(getNearbySnap()).toEqual([])
})

it('刷新被限流时脚下的圈留在原处并很快重试，换场后不沿用', async () => {
  const { frame } = connect()
  const limited = () => Response.json({ kind: 'RateLimited', retryAfterMs: 90 }, { status: 429 })
  const network = vi.fn(async () => limited()).mockResolvedValueOnce(Response.json([open]))
  vi.stubGlobal('fetch', network)
  const { result } = renderHook(() => useNearbyCircles(account.id, useLiveWorld().self?.avatar.tile ?? null))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  await act(async () => { result.current(); await vi.advanceTimersByTimeAsync(0) })
  expect(network).toHaveBeenCalledTimes(2)
  expect(getNearbySnap()).toEqual([open])
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(network).toHaveBeenCalledTimes(3)
  expect(getNearbySnap()).toEqual([open])
  act(() => frame({ kind: 'GateChanged', gate: { ...gate, presence: { ...gate.presence, scene: room, revision: nextRevision } } }))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getNearbySnap()).toEqual([])
})

it('画圈前数得清会邀请到谁，没有圈可邀时说明原因', () => {
  const others = new Map([agent(21, 4, 0), agent(22, 4, 1), agent(23, 0, 1)].map(a => [a.accountId, a]))
  const here = { self: { ...self, avatar: { ...self.avatar, tile: tile(0, 0) } }, others }
  expect(withinReach(here, 4, [])).toBe(2)
  expect(withinReach(here, 4, [AccountIdSchema.parse(fixtures.id(23))])).toBe(1)
  expect(withinReach({ self: null, others }, 4, [])).toBe(0)
  const mine = { ...circle(3, { kind: 'Proposed', expiresAt: fixtures.expiresAt }), members: [account.id] }
  expect(inviteHint(account.id, target, [])).toContain('画圈')
  expect(inviteHint(account.id, target, [mine])).toContain('等有人加入')
  expect(inviteHint(account.id, target, [{ ...mine, members: [account.id, target] }])).toContain('同一个圈')
  expect(inviteHint(account.id, target, [{ ...mine, phase: closed.phase }])).toContain('圈主')
})

it('圈的横幅说清谁能再请人', () => {
  const mine = { ...closed, creator: account.id, members: [account.id, target] }
  expect(circleStanding(account.id, 'member', mine, now)).toContain('只有你能请人')
  expect(circleStanding(target, 'member', mine, now)).toContain('由圈主请人')
  expect(circleStanding(target, 'visitor', mine, now)).toContain('要圈主邀请')
  const waiting = { ...mine, phase: circle(3, { kind: 'Proposed', expiresAt: fixtures.expiresAt }).phase }
  expect(circleStanding(account.id, 'member', waiting, now)).not.toContain('点人邀请')
  expect(circleStanding(target, 'visitor', waiting, now)).toContain('凭邀请加入')
})

it('圈到点没成才说一声，几秒后收起；成圈、提前离开或走远都不提', () => {
  const mine = { ...circle(3, { kind: 'Proposed', expiresAt: new Date(now + 60_000).toISOString() }), members: [account.id] }
  const at = (x: number) => ({ scene: mine.scene, tile: tile(x, 0) })
  const run = () => renderHook(({ x, circles }) => useFadedCircle(account.id, at(x), circles, 4),
    { initialProps: { x: 0, circles: [mine] as Parameters<typeof useFadedCircle>[2] } })
  const early = run()
  early.rerender({ x: 0, circles: [] })
  expect(early.result.current).toBeNull()
  const done = run(), away = run(), settled = run()
  act(() => { vi.advanceTimersByTime(60_000) })
  settled.rerender({ x: 0, circles: [{ ...mine, phase: closed.phase }] })
  settled.rerender({ x: 0, circles: [] })
  expect(settled.result.current).toBeNull()
  away.rerender({ x: 9, circles: [] })
  expect(away.result.current).toBeNull()
  done.rerender({ x: 0, circles: null })
  expect(done.result.current).toBeNull()
  done.rerender({ x: 0, circles: [] })
  expect(done.result.current).toBe(mine.name)
  act(() => { vi.advanceTimersByTime(8_000) })
  expect(done.result.current).toBeNull()
})

it('画圈扣费一次；余额不足时以服务端的 7 MP 为准', async () => {
  connect()
  vi.setSystemTime(now + 10)
  const pending = delay()
  const network = vi.fn(async (request: Request) => request.method === 'POST' ? pending.promise : Response.json(fixtures.card))
  vi.stubGlobal('fetch', network)
  const view = render(<CircleDrawDialog onClose={vi.fn()} refresh={vi.fn()} />)
  fireEvent.change(view.getByTestId('circle-name-input'), { target: { value: '自习' } })
  fireEvent.click(view.getByTestId('circle-draw-confirm'))
  fireEvent.click(view.getByTestId('circle-draw-confirm'))
  expect(getMpLedgerSnap()?.spends).toEqual([{ cost: 15, sentAtMs: now + 10 }])
  await act(async () => { pending.resolve(Response.json({ kind: 'NotEnoughMp', current: 7, required: 15 }, { status: 422 })) })
  expect(network.mock.calls.filter(([req]) => req.method === 'POST')).toHaveLength(1)
  expect(getMpLedgerSnap()).toMatchObject({ base: 7, spends: [] })
  expect(view.getByTestId('circle-draw-error').textContent).toContain('当前 7')
})

it('画圈网络结果未知先重读关系，手动重试复用原键和原预扣', async () => {
  connect()
  vi.setSystemTime(now + 10)
  const onClose = vi.fn()
  const sent: unknown[] = []
  const order: string[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'POST') {
      order.push('draw')
      const body: unknown = await request.json()
      sent.push(body)
      if (sent.length === 1) throw new Error('模拟连接中断')
      return Response.json({ ...fixtures.circle, name: '自习' })
    }
    if (request.url.includes('/relations')) {
      order.push('read')
      return Response.json(relations)
    }
    return Response.json(fixtures.card)
  })
  const view = render(<CircleDrawDialog onClose={onClose} refresh={vi.fn()} />)
  fireEvent.change(view.getByTestId('circle-name-input'), { target: { value: '自习' } })
  await act(async () => { fireEvent.click(view.getByTestId('circle-draw-confirm')) })
  expect(onClose).not.toHaveBeenCalled()
  expect(order).toEqual(['draw', 'read'])
  vi.setSystemTime(now + 20)
  await act(async () => { fireEvent.click(view.getByTestId('circle-draw-confirm')) })
  expect(order).toEqual(['draw', 'read', 'draw'])
  expect(sent[0]).toEqual(sent[1])
  expect(sent[0]).toMatchObject({ name: '自习' })
  expect(getMpLedgerSnap()?.spends).toEqual([{ cost: 15, sentAtMs: now + 10 }])
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('举报仅发原代次与行号，过期触发补读且保留失败提示', async () => {
  const onReported = vi.fn(), onLineExpired = vi.fn()
  const epoch = GlobalEpochSchema.parse(fixtures.c)
  const seq = GlobalSeqSchema.parse(7)
  const network = vi.fn(async (request: Request) => {
    const body: unknown = await request.json()
    expect(body).toEqual({ epoch, seq, reason: '广告刷屏' })
    return Response.json({ kind: 'NotFound', what: 'line' }, { status: 404 })
  })
  vi.stubGlobal('fetch', network)
  const view = render(<ReportForm target={{ kind: 'line', epoch, seq }} onClose={vi.fn()}
    onReported={onReported} onLineExpired={onLineExpired} />)
  fireEvent.click(view.getByText('广告刷屏'))
  await act(async () => { fireEvent.click(view.getByTestId('report-submit')) })
  expect(network).toHaveBeenCalledTimes(1)
  expect(view.getByRole('alert').textContent).toContain('已过期')
  expect(onLineExpired).toHaveBeenCalledTimes(1)
  expect(onReported).not.toHaveBeenCalled()
})
