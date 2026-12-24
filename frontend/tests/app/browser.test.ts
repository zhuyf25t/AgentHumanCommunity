// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { InboxEntrySchema } from '../../src/objects/chat/apiTypes/InboxEntry'
import { AccountSchema } from '../../src/objects/identity/Account'
import type { Event as Relay } from '../../src/objects/realtime/Event'
import { HomeTargetSchema } from '../../src/pages/objects/navigation/HomeTarget'
import { agoLabel, latestAgentActivity } from '../../src/pages/functions/navigation/latestAgentActivity'
import { getSessionVersion, setSession } from '../../src/system/session/sessionStore'
import { useRelaySync } from '../../src/pages/hooks/session/useRelaySync'
import { resetSocial } from '../../src/pages/stores/social/socialStore'
import { useCopyText } from '../../src/system/browser/useCopyText'
import { useVisiblePoll } from '../../src/system/browser/useVisiblePoll'

const account = AccountSchema.parse({ id: '9f044d9b-b73f-4583-a321-ba2d003b6e81', email: 'moon@school.invalid', handle: 'moon' })
const me = account.id
const conversation = '2306394b-7742-4fe9-b4f0-e9518e8c60fd'
const last = {
  conversation, seq: 3, body: '下一站去哪儿？', flags: [], sentAt: '2026-12-10T10:05:00.000Z',
  author: { kind: 'Player', id: me, via: 'Agent' }
}
const entry = InboxEntrySchema.parse({
  conversation, unread: 0, channel: { kind: 'InCircle', circle: '5d99d03d-219f-4a19-834d-d4641a0d0537' }, last
})

beforeEach(() => {
  vi.useFakeTimers()
  setSession({ kind: 'signedIn', actor: { account, via: 'Human' } })
})
afterEach(() => {
  cleanup()
  resetSocial()
  setSession({ kind: 'anonymous' }, 'check')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('导航目的地严格限制为单个分区或会话', () => {
  expect(HomeTargetSchema.safeParse({ view: 'requests' }).success).toBe(true)
  expect(HomeTargetSchema.safeParse({ open: conversation }).success).toBe(true)
  expect(HomeTargetSchema.safeParse({ open: conversation, view: 'list' }).success).toBe(false)
  expect(HomeTargetSchema.safeParse({ open: 'x' }).success).toBe(false)
  expect(HomeTargetSchema.safeParse({ open: conversation, body: 'x' }).success).toBe(false)
})

it('只显示自己的 Agent 最近发言，保留未知频道类型，时间到一天即隐藏', () => {
  const manual = InboxEntrySchema.parse({ ...entry, last: { ...last, author: { ...last.author, via: 'Human' } } })
  const other = InboxEntrySchema.parse({ ...entry, last: {
    ...last, sentAt: '2026-12-10T10:09:00.000Z', author: { ...last.author, id: '5f4d2865-a03b-4f9a-9852-837f7ec42dbf' }
  } })
  const tied = InboxEntrySchema.parse({ ...entry, last: { ...last, body: '同时发送' } })
  expect(latestAgentActivity([other, manual], null, me)).toBeNull()
  const latest = latestAgentActivity([entry, other, tied], null, me)
  if (!latest) throw new Error('缺少自己的 Agent 发言')
  expect(latest.target).toEqual({ kind: 'InCircle' })
  expect(latest.body).toBe(last.body)
  const start = Date.parse(last.sentAt)
  expect(agoLabel(latest.sentAt, start - 2_000)).toBe('刚刚')
  expect(agoLabel(latest.sentAt, start + 300_000)).toBe('5 分钟前')
  expect(agoLabel(latest.sentAt, start + 3_600_000)).toBe('1 小时前')
  expect(agoLabel(latest.sentAt, start + 86_400_000)).toBeNull()
})

it('请求中刷新只合并一轮，隐藏使结果失效，可见立即补读，完成后停止', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const reads: { current: () => boolean; done: (again: boolean) => void }[] = []
  const poll = (current: () => boolean) => new Promise<boolean>(done => { reads.push({ current, done }) })
  const { result } = renderHook(() => useVisiblePoll(me, 3_000, poll))
  await Promise.resolve()
  expect(reads).toHaveLength(1)
  const refresh = result.current
  refresh()
  refresh()
  refresh()
  expect(reads[0]?.current()).toBe(false)
  reads[0]?.done(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(reads).toHaveLength(2)
  visibility.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(reads[1]?.current()).toBe(false)
  reads[1]?.done(true)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(reads).toHaveLength(2)
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(reads).toHaveLength(3)
  reads[2]?.done(false)
  await vi.advanceTimersByTimeAsync(20_000)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(reads).toHaveLength(3)
})

it('传输错误退避至 30 秒，成功恢复原间隔，重新登录同一账号废弃旧任务', async () => {
  const poll = vi.fn<() => Promise<boolean | 'transport'>>().mockResolvedValue('transport')
  renderHook(() => useVisiblePoll(me, 3_000, poll))
  await vi.advanceTimersByTimeAsync(0)
  expect(poll).toHaveBeenCalledTimes(1)
  for (const delay of [5_000, 10_000, 20_000, 30_000]) {
    const count = poll.mock.calls.length
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(poll).toHaveBeenCalledTimes(count)
    await vi.advanceTimersByTimeAsync(1)
    expect(poll).toHaveBeenCalledTimes(count + 1)
  }
  poll.mockResolvedValue(true)
  await vi.advanceTimersByTimeAsync(30_000 + 3_000)
  expect(poll).toHaveBeenCalledTimes(7)
  const version = getSessionVersion()
  setSession({ kind: 'signedIn', actor: { account, via: 'Human' } })
  expect(getSessionVersion()).toBeGreaterThan(version)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(poll).toHaveBeenCalledTimes(7)
})

it('短时间多条推送只刷新一次，改用最新回调，退出后取消定时器', async () => {
  const old = vi.fn()
  const updated = vi.fn()
  const feedback = vi.fn()
  if (!entry.last) throw new Error('缺少消息')
  const event: Relay = { kind: 'Chat', event: { kind: 'Posted', message: entry.last } }
  const { result, rerender } = renderHook(social => useRelaySync(me, { social }, feedback), { initialProps: old })
  const receive = result.current
  receive(event)
  await vi.advanceTimersByTimeAsync(20)
  receive(event)
  rerender(updated)
  expect(result.current).toBe(receive)
  await vi.advanceTimersByTimeAsync(20)
  receive(event)
  await vi.advanceTimersByTimeAsync(60)
  expect(old).not.toHaveBeenCalled()
  expect(updated).toHaveBeenCalledTimes(1)
  expect(feedback).toHaveBeenCalledTimes(1)
  receive(event)
  feedback.mockClear()
  setSession({ kind: 'anonymous' })
  receive(event)
  await vi.advanceTimersByTimeAsync(120)
  expect(updated).toHaveBeenCalledTimes(1)
  expect(feedback).not.toHaveBeenCalled()
})

it('剪贴板拒绝时给出手动回退，不显示成功', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const { result } = renderHook(() => useCopyText())
  await act(async () => { await result.current.copy('校园邀请') })
  expect(result.current.state).toBe('manual')
  await act(async () => { await result.current.copy('校园邀请') })
  expect(result.current.state).toBe('copied')
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(result.current.state).toBe('idle')
})
