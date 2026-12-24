// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GlobalChatPageSchema } from '@/objects/community/apiTypes/GlobalChatPage'
import { GlobalLineIdSchema } from '@/objects/community/GlobalLineId'
import { GlobalLineSchema } from '@/objects/community/GlobalLine'
import { GlobalSpeechGateSchema } from '@/objects/community/GlobalSpeechGate'
import { resetSocial, updateSocial } from '@/pages/stores/social/socialStore'
import { GlobalChat } from '@/pages/WorldPage/components/GlobalChat'
import { applyGlobalPage, applyGlobalPost, speakNote } from '@/pages/WorldPage/components/GlobalChat/functions/mergeGlobalFeed'
import { useGlobalChat, validateDraft } from '@/pages/WorldPage/components/GlobalChat/hooks/useGlobalChat'
import { fixtures } from '../../apis/samples'
import { account, signIn } from './worldFixtures'

const lineId = (n: number) => GlobalLineIdSchema.parse('11111111-1111-4111-a111-' + String(n).padStart(12, '0'))
const now = Date.parse('2026-01-01T00:00:00.000Z')
const line = (n: number, at = now) => GlobalLineSchema.parse({
  id: lineId(n), from: n === 12 ? account.id : fixtures.b,
  handle: 'campus', text: '消息' + n, at: new Date(at).toISOString()
})
const page = (numbers: number[]) => GlobalChatPageSchema.parse({
  lines: numbers.map(n => line(n)), gate: { kind: 'Allowed' }
})
function delay<T>() {
  let resolve: (result: T) => void = () => { throw new Error('未初始化测试请求') }
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
beforeEach(() => {
  // jsdom 的 AbortSignal 不能传给 Node 原生 Request，使用同一运行时的实现。
  vi.stubGlobal('AbortController', transferableAbortController().constructor)
  vi.useFakeTimers()
  vi.setSystemTime(now)
  signIn()
})
afterEach(() => {
  cleanup()
  resetSocial()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('按服务端顺序补回缺口，同一消息只显示一次，空页也更新发言资格', () => {
  const initial = applyGlobalPage(null, page([10]), now)
  const posted = applyGlobalPost(initial, line(12), now)
  expect(posted.after).toBe(lineId(10))
  const complete = applyGlobalPage(posted, page([11, 12]), now)
  expect(complete.lines).toEqual([line(10), line(11), line(12)])
  expect(complete.after).toBe(lineId(12))
  expect(initial.lines).toHaveLength(1)
  const gate = GlobalSpeechGateSchema.parse({ kind: 'Muted', canSpeakAt: new Date(now + 1).toISOString() })
  const quiet = applyGlobalPage(complete, { ...page([]), gate }, now)
  expect(quiet.gate).toEqual(gate)
  expect(quiet.after).toBe(lineId(12))
  expect(speakNote(quiet.gate, now)).toContain('禁言')
  expect(speakNote(quiet.gate, now + 1)).toBeNull()
  const reported = { ...quiet, reported: new Set([lineId(10)]) }
  const overlap = applyGlobalPage(reported, page([10, 11, 12, 4]), now)
  expect(overlap.lines).toEqual([line(10), line(11), line(12), line(4)])
  expect(overlap.after).toBe(lineId(4))
  expect(overlap.reported).toEqual(new Set([lineId(10)]))
  expect(applyGlobalPost(overlap, line(12), now)).toBe(overlap)
})

it('包含恰好 30 分钟的行，只保留最新 200 条，移出窗口的举报标记同时释放', () => {
  const boundary = line(1, now - 30 * 60_000)
  const expired = line(2, now - 30 * 60_000 - 1)
  const feed = applyGlobalPage(null, { ...page([]), lines: [expired, boundary] }, now)
  expect(feed.lines).toEqual([boundary])
  const reported = { ...feed, reported: new Set([boundary.id]) }
  const full = page(Array.from({ length: 200 }, (_, i) => 205 - i))
  const merged = applyGlobalPage(reported, full, now)
  expect(merged.lines).toEqual(full.lines)
  expect(merged.reported.size).toBe(0)
})

it('拒绝删除字符后才能提交的输入，允许 200 个 Unicode 码点', () => {
  expect(validateDraft('  a\tb\n  ')).toMatchObject({ success: true, data: 'a b' })
  expect(validateDraft('a\u202eb').success).toBe(false)
  expect(validateDraft('a\u0001b').success).toBe(false)
  expect(validateDraft('🙂'.repeat(200)).success).toBe(true)
  expect(validateDraft('🙂'.repeat(201)).success).toBe(false)
})

it('按 Esc 放下全服输入框，方向键才能走路，草稿留着', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(page([10]))))
  render(createElement(GlobalChat, { accountId: account.id, visible: true, reloadRelations: () => undefined }))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  const input = screen.getByTestId('global-input')
  input.focus()
  fireEvent.change(input, { target: { value: '大家好' } })
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
  expect(document.activeElement).toBe(input)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(document.activeElement).not.toBe(input)
  expect(input).toHaveProperty('value', '大家好')
})

it('离开世界页再回来，全服里写了一半的话还在；重新登录后不带过去，发出后也不再留着', async () => {
  vi.stubGlobal('fetch', async (request: Request) => Response.json(request.method === 'POST' ? line(12) : page([10])))
  const first = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  act(() => first.result.current.edit('写到一半'))
  first.unmount()
  const back = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(back.result.current.draft).toBe('写到一半')
  act(() => back.result.current.edit('消息12'))
  await act(async () => { await back.result.current.send() })
  expect(back.result.current.command.kind).toBe('succeeded')
  back.unmount()
  const sent = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(sent.result.current.draft).toBe('')
  act(() => sent.result.current.edit('又写一半'))
  sent.unmount()
  signIn()
  const again = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(again.result.current.draft).toBe('')
})

it('屏蔽名单没读到时不显示消息，给出重试', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(page([10]))))
  updateSocial(state => ({ ...state, relations: { kind: 'failed', failure: { kind: 'transport', reason: 'network', message: '连不上' } } }))
  const reloadRelations = vi.fn()
  render(createElement(GlobalChat, { accountId: account.id, visible: true, reloadRelations }))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(screen.queryByTestId('global-line')).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('屏蔽名单加载失败')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(reloadRelations).toHaveBeenCalledTimes(1)
})

export async function checkGlobalGap(): Promise<void> {
  const next = delay<Response>()
  const requests: Request[] = []
  const network = vi.fn(async (request: Request) => {
    requests.push(request)
    if (request.method === 'POST') return Response.json(line(12))
    if (requests.length === 1) return Response.json(page([10]))
    return next.promise
  })
  vi.stubGlobal('fetch', network)
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: lineId(10) } })
  act(() => result.current.edit('消息12'))
  await act(async () => { await Promise.all([result.current.send(), result.current.send()]) })
  expect(requests.map(request => request.method)).toEqual(['GET', 'POST', 'GET'])
  expect(await requests[1]?.json()).toEqual({ text: '消息12' })
  expect(new URL(requests[0]?.url ?? '').search).toBe('')
  const cursor = new URL(requests[2]?.url ?? '').searchParams
  expect([...cursor.entries()]).toEqual([['after', lineId(10)]])
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: lineId(10), lines: [line(10), line(12)] } })
  await act(async () => { next.resolve(Response.json(page([11, 12]))) })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: lineId(12), lines: [line(10), line(11), line(12)] } })
}
it('POST 先确认，GET 仍从上一次读到的消息开始，补齐中间的消息', checkGlobalGap)

it('读取期间产生的举报标记不会被稍后返回的页面覆盖', async () => {
  const next = delay<Response>()
  let reads = 0
  vi.stubGlobal('fetch', async () => ++reads === 1 ? Response.json(page([7])) : next.promise)
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  act(() => result.current.hideReported(lineId(7)))
  await act(async () => { next.resolve(Response.json(page([8]))) })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: {
    after: lineId(8), reported: new Set([lineId(7)]), lines: [line(7), line(8)]
  } })
})

it('隐藏面板停读，重新打开保留草稿；429 以服务器给出的毫秒数为准', async () => {
  const network = vi.fn(async (request: Request) => request.method === 'GET' ? Response.json(page([])) :
    Response.json({ kind: 'RateLimited', retryAfterMs: 1199 }, { status: 429 }))
  vi.stubGlobal('fetch', network)
  const { result, rerender } = renderHook((visible: boolean) => useGlobalChat(account.id, visible), { initialProps: true })
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  act(() => result.current.edit('你好'))
  await act(async () => { await result.current.send() })
  expect(result.current.retryAtMs).toBe(now + 1199)
  await act(async () => { await vi.advanceTimersByTimeAsync(1198); await result.current.send() })
  expect(network.mock.calls.filter(([r]) => r.method === 'POST')).toHaveLength(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(1); await result.current.send() })
  expect(network.mock.calls.filter(([r]) => r.method === 'POST')).toHaveLength(2)
  rerender(false)
  const calls = network.mock.calls.length
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
  expect(network).toHaveBeenCalledTimes(calls)
  rerender(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(network).toHaveBeenCalledTimes(calls + 1)
  expect(result.current.draft).toBe('你好')
})

it('GET 已看见消息时迟到的 POST 不重复追加，保留在途期间编辑的新草稿', async () => {
  const stale = delay<Response>()
  let reads = 0
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'POST') return stale.promise
    return Response.json(++reads === 1 ? page([7]) : reads === 2 ? page([12]) : page([]))
  })
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  act(() => result.current.edit('消息12'))
  act(() => { void result.current.send() })
  act(() => result.current.edit('另一段文字'))
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  await act(async () => { stale.resolve(Response.json(line(12))) })
  expect(result.current.feed).toMatchObject({ data: { after: lineId(12), lines: [line(7), line(12)] } })
  expect(result.current.draft).toBe('另一段文字')
  expect(result.current.command.kind).toBe('succeeded')
  expect(reads).toBe(3)
})

it('读过消息后断网，消息留在原处并标明可能不新，恢复后标记消失', async () => {
  let reads = 0
  vi.stubGlobal('fetch', async () => {
    reads++
    if (reads === 1) return Response.json(page([5]))
    if (reads === 2) throw new TypeError('Failed to fetch')
    return Response.json(page([6]))
  })
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: lineId(5), lines: [line(5)] } })
  expect(result.current.stale).toBe(true)
  await act(async () => { result.current.refresh() })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: lineId(6), lines: [line(5), line(6)] } })
  expect(result.current.stale).toBe(false)
})

it('读取被限流时已有消息和草稿都留在原处，首次读取就被限流仍照实提示', async () => {
  let reads = 0
  const limited = () => Response.json({ kind: 'RateLimited', retryAfterMs: 90 }, { status: 429 })
  vi.stubGlobal('fetch', async () => ++reads === 2 ? Response.json(page([5])) : limited())
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(result.current.feed.kind).toBe('failed')
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  act(() => result.current.edit('写到一半'))
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(reads).toBe(3)
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { lines: [line(5)] } })
  expect(result.current.draft).toBe('写到一半')
})

it('损坏的分页不推进游标，手动补读仍从上次成功的 GET 开始', async () => {
  const requests: Request[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(request)
    if (requests.length === 1) return Response.json(page([5]))
    if (requests.length === 2) return Response.json({ ...page([]), lines: [line(6), line(6)] })
    return Response.json(page([6, 7]))
  })
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(result.current.feed).toMatchObject({ kind: 'failed', failure: { reason: 'response' } })
  await act(async () => { result.current.refresh() })
  expect(new URL(requests.at(-1)?.url ?? '').searchParams.get('after')).toBe(lineId(5))
  expect(result.current.feed).toMatchObject({ data: { after: lineId(7), lines: [line(5), line(6), line(7)] } })
})
