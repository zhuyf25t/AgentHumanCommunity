// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GlobalChatPageSchema } from '@/apis/community/objects/apiTypes/GlobalChatPage'
import { GlobalEpochSchema } from '@/apis/community/objects/global/GlobalEpoch'
import { GlobalLineSchema } from '@/apis/community/objects/global/GlobalLine'
import { GlobalSpeechGateSchema } from '@/apis/community/objects/global/GlobalSpeechGate'
import { resetSocial, updateSocial } from '@/features/social/socialStore'
import { GlobalChat } from '@/pages/WorldPage/components/GlobalChat'
import { applyGlobalPage, applyGlobalPost, mergeLines, speakNote } from '@/pages/WorldPage/components/GlobalChat/mergeGlobalFeed'
import { useGlobalChat, validateDraft } from '@/pages/WorldPage/components/GlobalChat/useGlobalChat'
import { fixtures } from '../../apis/samples'
import { account, signIn } from './worldFixtures'

const epoch = GlobalEpochSchema.parse(fixtures.b)
const other = GlobalEpochSchema.parse(fixtures.c)
const now = Date.parse('2026-01-01T00:00:00.000Z')
const line = (seq: number, run = epoch, at = now) => GlobalLineSchema.parse({
  epoch: run, seq, from: seq === 12 ? account.id : fixtures.b,
  handle: 'campus', text: '消息' + seq, at: new Date(at).toISOString()
})
const page = (seqs: number[], run = epoch) => GlobalChatPageSchema.parse({
  epoch: run, lines: seqs.map(seq => line(seq, run)), gate: { kind: 'Allowed' }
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

it('按序补回缺口，换代后同序号可独立举报，空页也更新发言资格', () => {
  const initial = applyGlobalPage(null, page([10]), now)
  const posted = applyGlobalPost(initial, line(12), now)
  expect(posted.after).toBe(10)
  const complete = applyGlobalPage(posted, page([11, 12]), now)
  expect(complete.lines.map(l => l.seq)).toEqual([10, 11, 12])
  expect(complete.after).toBe(12)
  expect(initial.lines).toHaveLength(1)
  const gate = GlobalSpeechGateSchema.parse({ kind: 'Muted', canSpeakAt: new Date(now + 1).toISOString() })
  const quiet = applyGlobalPage(complete, { ...page([]), gate }, now)
  expect(quiet.gate).toEqual(gate)
  expect(quiet.after).toBe(12)
  expect(speakNote(quiet.gate, now)).toContain('禁言')
  expect(speakNote(quiet.gate, now + 1)).toBeNull()
  const reported = { ...quiet, reported: new Set([line(10).seq]) }
  const restarted = applyGlobalPage(reported, page([], other), now)
  expect(restarted.after).toBe(0)
  expect(restarted.reported.size).toBe(0)
  expect(applyGlobalPost(restarted, line(12), now)).toBe(restarted)
})

it('包含恰好 30 分钟的行，先过滤代次再截取最新 200 条', () => {
  const boundary = line(1, epoch, now - 30 * 60_000)
  const expired = line(2, epoch, now - 30 * 60_000 - 1)
  expect(mergeLines(epoch, [expired, boundary], [line(3, other)], now)).toEqual([boundary])
  const sorted = mergeLines(epoch, [], Array.from({ length: 205 }, (_, i) => line(205 - i)), now)
  expect(sorted).toHaveLength(200)
  expect(sorted[0]?.seq).toBe(6)
  expect(sorted.at(-1)?.seq).toBe(205)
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
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: 10 } })
  act(() => result.current.edit('消息12'))
  await act(async () => { await Promise.all([result.current.send(), result.current.send()]) })
  expect(requests.map(request => request.method)).toEqual(['GET', 'POST', 'GET'])
  expect(await requests[1]?.json()).toEqual({ text: '消息12' })
  expect(new URL(requests[0]?.url ?? '').search).toBe('')
  const cursor = new URL(requests[2]?.url ?? '').searchParams
  expect(cursor.get('epoch')).toBe(epoch)
  expect(cursor.get('after')).toBe('10')
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: 10, lines: [line(10), line(12)] } })
  await act(async () => { next.resolve(Response.json(page([11, 12]))) })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: 12, lines: [line(10), line(11), line(12)] } })
}
it('POST 先确认 12，GET 仍用 after=10，补齐 11、12 后不漏不重', checkGlobalGap)

it('新代次发送回执先返回，旧 GET 不得复活旧消息，下次 GET 不带游标', async () => {
  const stale = delay<Response>()
  const requests: Request[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(request)
    if (request.method === 'POST') return Response.json(line(12, other))
    if (requests.length === 1) return Response.json(page([7]))
    if (requests.length === 2) return stale.promise
    return Response.json(page([7, 12], other))
  })
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  act(() => {
    result.current.hideReported(epoch, line(7).seq)
    result.current.edit('消息12')
  })
  await act(async () => { await result.current.send() })
  expect(result.current.feed.kind).toBe('loading')
  await act(async () => { stale.resolve(Response.json(page([8]))) })
  expect(new URL(requests.at(-1)?.url ?? '').search).toBe('')
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: {
    epoch: other, after: 12, reported: new Set(), lines: [line(7, other), line(12, other)]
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

it('GET 已切换代次时丢弃迟到的旧 POST，保留在途期间编辑的新草稿', async () => {
  const stale = delay<Response>()
  let reads = 0
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'POST') return stale.promise
    return Response.json(++reads === 1 ? page([7]) : page([1], other))
  })
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  act(() => result.current.edit('消息12'))
  act(() => { void result.current.send() })
  act(() => result.current.edit('另一段文字'))
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  await act(async () => { stale.resolve(Response.json(line(12))) })
  expect(result.current.feed).toMatchObject({ data: { epoch: other, after: 1, lines: [line(1, other)] } })
  expect(result.current.draft).toBe('另一段文字')
  expect(result.current.command.kind).toBe('idle')
  expect(reads).toBe(2)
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
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: 5, lines: [line(5)] } })
  expect(result.current.stale).toBe(true)
  await act(async () => { result.current.refresh() })
  expect(result.current.feed).toMatchObject({ kind: 'ready', data: { after: 6, lines: [line(5), line(6)] } })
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
    if (requests.length === 2) return Response.json({ ...page([]), lines: [line(7), line(6)] })
    return Response.json(page([6, 7]))
  })
  const { result } = renderHook(() => useGlobalChat(account.id, true))
  await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
  expect(result.current.feed).toMatchObject({ kind: 'failed', failure: { reason: 'response' } })
  await act(async () => { result.current.refresh() })
  expect(new URL(requests.at(-1)?.url ?? '').searchParams.get('after')).toBe('5')
  expect(result.current.feed).toMatchObject({ data: { after: 7, lines: [line(5), line(6), line(7)] } })
})
