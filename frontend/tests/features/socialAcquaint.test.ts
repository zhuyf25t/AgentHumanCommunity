// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AcquaintRequestSchema, type AcquaintRequest } from '../../src/apis/social/objects/apiTypes/friends/AcquaintRequest'
import { RelationsSchema } from '../../src/apis/social/objects/apiTypes/Relations'
import { WorldInfoSchema } from '../../src/apis/world/objects/apiTypes/campus/WorldInfo'
import { AgentGateSchema } from '../../src/apis/world/objects/control/AgentGate'
import { MpSchema } from '../../src/apis/world/objects/avatars/Mp'
import { useAcquaint } from '../../src/features/social/hooks/useAcquaint'
import { resetSocial, updateSocial } from '../../src/features/social/socialStore'
import * as live from '../../src/features/world/stores/liveWorldStore'
import { clearMp, getMpLedgerSnap, resetMp } from '../../src/features/world/stores/mpStore'
import * as world from '../../src/features/world/stores/worldStore'
import { fixtures } from '../apis/samples'
import { at, delayed, login, me, now, peer } from './socialFixtures'

const relations = RelationsSchema.parse({ friends: [], blocked: [], circles: [], groups: [], incoming: [], outgoing: [] })
const response = { from: me, to: peer, subject: { kind: 'Acquaint' }, expiresAt: at(60_000) }

beforeEach(() => {
  // jsdom 没有自己的 Request。与 Node 原生 Request 配套使用同一实现的 AbortSignal。
  vi.stubGlobal('AbortController', transferableAbortController().constructor)
  vi.useFakeTimers({ now })
  login()
  const info = WorldInfoSchema.parse(fixtures.info)
  const gate = AgentGateSchema.parse({ ...fixtures.gate, presence: { ...fixtures.presence, scene: fixtures.scene } })
  vi.spyOn(world, 'getWorldInfoSnap').mockReturnValue(info)
  vi.spyOn(live, 'getLiveWorldSnap').mockReturnValue({
    accountId: me, connection: { kind: 'live', view: 'world', role: 'Monitor' },
    gate, lease: null, self: null, resolvedThrough: null, others: new Map()
  })
  resetMp(MpSchema.parse(100))
  vi.advanceTimersByTime(1)
  updateSocial(state => ({ ...state, relations: { kind: 'ready', data: relations } }))
})

afterEach(() => {
  cleanup()
  resetSocial()
  clearMp()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('真实 API 序列化保留重试键和首次扣费时间，重复点击只发一笔', async () => {
  const submitted: AcquaintRequest[] = []
  const post = vi.spyOn(globalThis, 'fetch').mockImplementation(async raw => {
    if (!(raw instanceof Request)) throw new TypeError('需要 Request')
    submitted.push(AcquaintRequestSchema.parse(await raw.json()))
    if (submitted.length === 1) throw new Error('中断')
    return Response.json(response)
  })
  const refresh = vi.fn()
  const { result, unmount } = renderHook(() => useAcquaint(refresh))
  await act(async () => {
    await Promise.all([result.current.greet(peer, '  你好 '), result.current.greet(peer, '你好')])
  })
  expect(post).toHaveBeenCalledTimes(1)
  expect(result.current.status(peer).kind).toBe('failed')
  expect(getMpLedgerSnap()?.spends).toEqual([])
  unmount()
  const retry = renderHook(() => useAcquaint(refresh))
  vi.advanceTimersByTime(500)
  await act(() => retry.result.current.greet(peer, '你好'))
  expect(submitted).toHaveLength(2)
  expect(submitted[0]?.opening).toBe('你好')
  expect(submitted[1]).toEqual(submitted[0])
  expect(retry.result.current.status(peer).kind).toBe('succeeded')
  expect(getMpLedgerSnap()?.spends).toEqual([{ sentAtMs: now + 1, cost: fixtures.rules.acquaintCost }])
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('更改开场白时生成新键，空白不序列化，无效输入和屏蔽都不请求', async () => {
  const entries: AcquaintRequest[] = []
  const post = vi.spyOn(globalThis, 'fetch').mockImplementation(async raw => {
    if (!(raw instanceof Request)) throw new TypeError('需要 Request')
    entries.push(AcquaintRequestSchema.parse(await raw.json()))
    throw new Error('中断')
  })
  const { result } = renderHook(() => useAcquaint(vi.fn()))
  await act(() => result.current.greet(peer, '😀'.repeat(201)))
  expect(post).not.toHaveBeenCalled()
  await act(() => result.current.greet(peer, '😀'.repeat(200)))
  await act(() => result.current.greet(peer, ' '))
  expect(entries).toHaveLength(2)
  expect(entries[1]?.key).not.toBe(entries[0]?.key)
  expect(entries[1]).not.toHaveProperty('opening')
  updateSocial(state => ({ ...state, relations: { kind: 'ready', data: { ...relations, blocked: [peer] } } }))
  await act(() => result.current.greet(peer))
  expect(post).toHaveBeenCalledTimes(2)
  expect(result.current.status(peer)).toMatchObject({ failure: { error: { kind: 'Forbidden', reason: 'blocked' } } })
})

it('收到更新的余额后，旧成功回执不得再次扣费', async () => {
  const pending = delayed<Response>()
  vi.spyOn(globalThis, 'fetch').mockReturnValue(pending.promise)
  const { result } = renderHook(() => useAcquaint(vi.fn()))
  await act(async () => {
    const sent = result.current.greet(peer)
    vi.advanceTimersByTime(100)
    resetMp(MpSchema.parse(92))
    pending.finish(Response.json(response))
    await sent
  })
  expect(result.current.status(peer).kind).toBe('succeeded')
  expect(getMpLedgerSnap()).toMatchObject({ base: 92, spends: [] })
})
