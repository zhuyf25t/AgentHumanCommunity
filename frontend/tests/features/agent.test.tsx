// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AnswerAskAPI } from '../../src/apis/agent/asks/AnswerAskAPI'
import { GetAsksAPI } from '../../src/apis/agent/asks/GetAsksAPI'
import { OwnerAskSchema, type OwnerAsk } from '../../src/apis/agent/objects/owner/OwnerAsk'
import { AskCards } from '../../src/features/agent/AskCards'
import { selectAnswer } from '../../src/features/agent/answerAsk'
import { addAsk, beginAskRead, clearAsks, getAsksSnap, removeAsk } from '../../src/features/agent/askStore'
import { useLoadAsks } from '../../src/features/agent/useLoadAsks'
import type { Outcome } from '../../src/platform/http/Outcome'
import { another, at, delayed, login, me, now, uuid } from './socialFixtures'

const first = OwnerAskSchema.parse({
  id: uuid(11), question: '<em>选哪一个？</em>', options: ['散步', '去图书馆'],
  askedAt: at(-10), expiresAt: at(1_000)
})
const next = OwnerAskSchema.parse({ ...first, id: uuid(12), askedAt: at(-5), expiresAt: at(90_000) })

beforeEach(() => {
  login()
  vi.useFakeTimers({ now })
})

afterEach(() => {
  cleanup()
  clearAsks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('回答只能使用仍生效的实际选项', () => {
  expect(selectAnswer(first, 1, now)).toEqual({ ask: first.id, choice: 1 })
  for (const index of [-1, 0.1, 2, 3]) expect(selectAnswer(first, index, now)).toBeNull()
  expect(selectAnswer(first, 1, now + 1_000)).toBeNull()
  expect(selectAnswer(first, 1, NaN)).toBeNull()
})

it('列表按提问时间排序去重，未知编号的关闭、后续读取或登出使旧快照失效', () => {
  const slow = beginAskRead()
  removeAsk(first.id)
  expect(slow([first])).toBe(false)
  addAsk(first)
  expect(getAsksSnap()).toEqual([])
  clearAsks()
  const older = beginAskRead()
  const latest = beginAskRead()
  expect(older([first])).toBe(false)
  expect(latest([next, first, next])).toBe(true)
  expect(getAsksSnap()).toEqual([first, next])
  addAsk(first)
  expect(getAsksSnap()).toHaveLength(2)
  const stale = beginAskRead()
  clearAsks()
  expect(stale([first])).toBe(false)
  expect(getAsksSnap()).toEqual([])
})

it('首轮关闭通知触发一次合并补读，到期只移除对应卡片', async () => {
  const delayedRead = delayed<Outcome<readonly OwnerAsk[]>>()
  const loads = vi.spyOn(GetAsksAPI.prototype, 'send')
    .mockReturnValueOnce(delayedRead.promise)
    .mockResolvedValue({ kind: 'succeeded', result: [first] })
  const answers = vi.spyOn(AnswerAskAPI.prototype, 'send')
  renderHook(() => useLoadAsks(me))
  await act(() => vi.advanceTimersByTimeAsync(0))
  removeAsk(next.id)
  removeAsk(next.id)
  delayedRead.finish({ kind: 'succeeded', result: [first, next] })
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(loads).toHaveBeenCalledTimes(2)
  expect(getAsksSnap()).toEqual([first])
  await act(() => vi.advanceTimersByTimeAsync(1_000))
  expect(getAsksSnap()).toEqual([])
  expect(answers).not.toHaveBeenCalled()
})

it('同题双击只发一次且不锁其他卡，已关闭题的失败回包不可恢复它', async () => {
  const answer = delayed<Outcome<void>>()
  const sends = vi.spyOn(AnswerAskAPI.prototype, 'send').mockReturnValue(answer.promise)
  addAsk(first)
  addAsk(next)
  render(<AskCards />)
  expect(screen.getAllByText(first.question)).toHaveLength(2)
  expect(document.querySelector('em')).toBeNull()
  const buttons = screen.getAllByRole('button', { name: '去图书馆' })
  const target = buttons[0]
  if (!target) throw new Error('未显示第二选项')
  fireEvent.click(target)
  fireEvent.click(target)
  expect(sends).toHaveBeenCalledTimes(1)
  expect(sends.mock.instances[0]).toMatchObject({ input: { ask: first.id, choice: 1 } })
  expect(buttons[1]?.hasAttribute('disabled')).toBe(false)
  act(() => removeAsk(first.id))
  await act(async () => {
    answer.finish({ kind: 'failed', failure: { kind: 'transport', reason: 'timeout', message: '请求超时' } })
    await answer.promise
  })
  expect(getAsksSnap()).toEqual([next])
  expect(screen.queryByRole('alert')).toBeNull()
})

it('回答途中卡片撤下或离开页面不取消请求，登出才取消', async () => {
  const signals: (AbortSignal | undefined)[] = []
  vi.spyOn(AnswerAskAPI.prototype, 'send').mockImplementation(signal => {
    signals.push(signal)
    return delayed<Outcome<void>>().promise
  })
  addAsk(first)
  addAsk(next)
  const view = render(<AskCards />)
  for (const button of screen.getAllByRole('button', { name: '去图书馆' })) fireEvent.click(button)
  act(() => removeAsk(first.id))
  view.unmount()
  expect(signals.map(signal => signal?.aborted)).toEqual([false, false])
  render(<AskCards />)
  fireEvent.click(screen.getByRole('button', { name: '去图书馆' }))
  act(() => login(another))
  expect(signals[2]?.aborted).toBe(true)
})

it('网络失败可重试，服务端确认问题关闭后移除', async () => {
  vi.spyOn(AnswerAskAPI.prototype, 'send').mockResolvedValueOnce({
    kind: 'failed', failure: { kind: 'transport', reason: 'network', message: '断开' }
  }).mockResolvedValueOnce({
    kind: 'failed', failure: { kind: 'command', error: { kind: 'Conflict', reason: 'ask closed' } }
  })
  addAsk(first)
  render(<AskCards />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '散步' })) })
  expect(screen.getByRole('alert').textContent).toContain('重试')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '散步' })) })
  expect(screen.queryByTestId('ask-cards')).toBeNull()
})

it('换号后旧账号查询不能写入新登录', async () => {
  const pending = delayed<Outcome<readonly OwnerAsk[]>>()
  vi.spyOn(GetAsksAPI.prototype, 'send').mockReturnValue(pending.promise)
  renderHook(() => useLoadAsks(me))
  await act(() => vi.advanceTimersByTimeAsync(0))
  login(another)
  pending.finish({ kind: 'succeeded', result: [first] })
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(getAsksSnap()).toEqual([])
})
