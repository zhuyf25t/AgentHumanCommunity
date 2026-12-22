// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { GetCommunityInfoAPI } from '../../src/apis/community/GetCommunityInfoAPI'
import { ActorSchema, type Actor } from '../../src/apis/identity/objects/Actor'
import { LoginAPI } from '../../src/apis/identity/sessions/LoginAPI'
import { RegisterAPI } from '../../src/apis/identity/sessions/RegisterAPI'
import { getSessionSnap, setSession } from '../../src/app/session/sessionStore'
import AuthPage from '../../src/pages/AuthPage'
import InfoPage from '../../src/pages/InfoPage'
import type { Outcome } from '../../src/platform/http/Outcome'

const actor = ActorSchema.parse({
  via: 'Human',
  account: { id: '787ff715-04a5-4854-8353-fa146b20ba80', email: 'user@local.invalid', handle: 'a_1' }
})
const badPassword = { kind: 'failed', failure: { kind: 'command', error: { kind: 'Unauthenticated' } } } satisfies Outcome<Actor>
const timeout = { kind: 'failed', failure: { kind: 'transport', reason: 'timeout', message: '请求超时' } } satisfies Outcome<Actor>

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setSession({ kind: 'anonymous' }, 'check')
})

async function visit(path: string, state?: unknown) {
  await act(async () => {
    render(<StrictMode><MemoryRouter initialEntries={[{ pathname: path, state }]}><Routes>
      <Route path="/people" element={<p>找同学页</p>} />
      <Route path="/" element={<p>校园入口</p>} />
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route path="/privacy" element={<InfoPage kind="privacy" />} />
      <Route path="/terms" element={<InfoPage kind="terms" />} />
      <Route path="/welcome" element={<InfoPage kind="welcome" />} />
    </Routes></MemoryRouter></StrictMode>)
  })
}

function field(name: string): HTMLInputElement {
  const input = screen.getByTestId('auth-' + name)
  if (!(input instanceof HTMLInputElement)) throw new Error('缺少输入框 ' + name)
  return input
}

function type(name: string, value: string) {
  fireEvent.change(field(name), { target: { value } })
}

function fill() {
  type('email', '  USER@LOCAL.INVALID ')
  type('password', ' abcdef ')
  if (screen.queryByTestId('auth-handle')) type('handle', 'a_1')
}

async function submit() {
  await act(async () => { fireEvent.click(screen.getByTestId('auth-submit')) })
}

it('登录不查注册策略，不携带注册字段，密码原样传输，401 留在登录页', async () => {
  const policy = vi.spyOn(GetCommunityInfoAPI.prototype, 'send')
  const send = vi.spyOn(LoginAPI.prototype, 'send').mockResolvedValue(badPassword)
  await visit('/login')
  expect(policy).not.toHaveBeenCalled()
  expect(field('password').autocomplete).toBe('current-password')
  fill()
  await submit()
  expect(send.mock.instances[0]).toMatchObject({ input: { email: 'user@local.invalid', password: ' abcdef ' } })
  expect(send.mock.instances[0]).not.toHaveProperty('input.invite')
  expect(send.mock.instances[0]).not.toHaveProperty('input.handle')
  expect(screen.getByRole('alert').textContent).toBe('邮箱或密码不正确')
  expect(field('password').matches(':enabled')).toBe(true)
  type('email', 'other@local.invalid')
  expect(screen.queryByRole('alert')).toBeNull()
  await submit()
  expect(screen.getByRole('alert').textContent).toBe('邮箱或密码不正确')
})

it('登录失效后说明缘由，登录完回到原来那页，中途改去注册也不丢', async () => {
  setSession({ kind: 'signedIn', actor: { account: actor.account, via: 'Human' } })
  setSession({ kind: 'anonymous' }, 'check')
  vi.spyOn(GetCommunityInfoAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: { inviteRequired: false } })
  vi.spyOn(LoginAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: actor })
  await visit('/login', { from: '/people' })
  expect(screen.getByTestId('session-lapsed')).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByRole('link', { name: /注册/ })) })
  expect(screen.getByTestId('auth-handle')).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByRole('link', { name: /登录/ })) })
  fill()
  await submit()
  expect(screen.getByText('找同学页')).toBeDefined()
})

it('邮箱和密码按 UTF-16 长度校验，只清除正在编辑的字段提示', async () => {
  const send = vi.spyOn(LoginAPI.prototype, 'send').mockResolvedValue(badPassword)
  await visit('/login')
  type('email', 'a'.repeat(251) + '@b.c')
  type('password', '🙂🙂🙂a')
  await submit()
  expect(document.activeElement).toBe(field('email'))
  expect(send).not.toHaveBeenCalled()
  type('email', 'a'.repeat(250) + '@b.c')
  expect(screen.queryByTestId('field-error-email')).toBeNull()
  expect(screen.getByTestId('field-error-password')).toBeDefined()
  type('password', '🙂'.repeat(4))
  await submit()
  expect(send).toHaveBeenCalledTimes(1)
  type('password', 'b'.repeat(129))
  await submit()
  expect(document.activeElement).toBe(field('password'))
  expect(send).toHaveBeenCalledTimes(1)
  type('password', 'b'.repeat(128))
  await submit()
  expect(send).toHaveBeenCalledTimes(2)
})

it('公开用户名先校验，邀请码仅分隔符视作缺失，一次提交只触发一次注册', async () => {
  const info = vi.spyOn(GetCommunityInfoAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: { inviteRequired: true } })
  let resolveRequest: (outcome: Outcome<Actor>) => void = () => { throw new Error('尚未注册') }
  const send = vi.spyOn(RegisterAPI.prototype, 'send').mockImplementation(() =>
    new Promise(resolve => { resolveRequest = resolve }))
  await visit('/register')
  expect(info).toHaveBeenCalledTimes(1)
  expect(field('password').autocomplete).toBe('new-password')
  fill()
  type('invite', ' - - ')
  for (const bad of ['Abc', 'ab', 'a'.repeat(21)]) {
    type('handle', bad)
    await submit()
    expect(document.activeElement).toBe(field('handle'))
  }
  type('handle', 'a_1')
  await submit()
  expect(document.activeElement).toBe(field('invite'))
  expect(send).not.toHaveBeenCalled()
  type('invite', 'ABCDEFGH')
  const form = field('password').form
  if (!form) throw new Error('找不到表单')
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(send).toHaveBeenCalledTimes(1)
  expect(form.getAttribute('aria-busy')).toBe('true')
  expect(send.mock.instances[0]).toMatchObject({
    input: { email: 'user@local.invalid', password: ' abcdef ', handle: 'a_1', invite: 'ABCDEFGH' }
  })
  await act(async () => { resolveRequest({ kind: 'succeeded', result: actor }) })
  expect(screen.getByText('校园入口')).toBeDefined()
  expect(getSessionSnap()).toEqual({ kind: 'signedIn', actor })
})

it('邀请码策略读失败时显示可选项，重试成功后隐藏并舍弃旧值，服务器拒绝后重新显示', async () => {
  const info = vi.spyOn(GetCommunityInfoAPI.prototype, 'send')
    .mockResolvedValueOnce(timeout).mockResolvedValue({ kind: 'succeeded', result: { inviteRequired: false } })
  const send = vi.spyOn(RegisterAPI.prototype, 'send')
    .mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'command', error: { kind: 'Forbidden', reason: 'invite' } } })
    .mockResolvedValue(timeout)
  await visit('/register')
  fill()
  type('invite', 'STALE')
  await act(async () => { fireEvent.click(screen.getByText('重新读取注册设置')) })
  expect(screen.queryByTestId('auth-invite')).toBeNull()
  await submit()
  expect(send.mock.instances[0]).not.toHaveProperty('input.invite')
  expect(info).toHaveBeenCalledTimes(3)
  expect(field('invite').value).toBe('')
  expect(field('password').value).toBe(' abcdef ')
  type('invite', 'FRESH')
  await submit()
  expect(send).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('alert').textContent).toContain('请先尝试登录')
})

it('切换到登录后丢弃注册回包，清除密码和邀请码', async () => {
  vi.spyOn(GetCommunityInfoAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: { inviteRequired: true } })
  let resolveRequest: (outcome: Outcome<Actor>) => void = () => { throw new Error('尚未注册') }
  vi.spyOn(RegisterAPI.prototype, 'send').mockImplementation(() =>
    new Promise(resolve => { resolveRequest = resolve }))
  await visit('/register')
  fill()
  type('invite', 'ABCDEFGH')
  await submit()
  await act(async () => { fireEvent.click(screen.getByText('登录')) })
  await act(async () => { resolveRequest({ kind: 'succeeded', result: actor }) })
  expect(screen.getByText('登录账号')).toBeDefined()
  expect(field('password').value).toBe('')
  expect(screen.queryByTestId('auth-invite')).toBeNull()
  expect(getSessionSnap().kind).not.toBe('signedIn')
})

it('成功回包中的 Agent 身份被拒绝', async () => {
  vi.spyOn(LoginAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: { ...actor, via: 'Agent' } })
  await visit('/login')
  fill()
  await submit()
  expect(getSessionSnap().kind).not.toBe('signedIn')
  expect(screen.getByRole('alert').textContent).toContain('无法确认人类账号')
})

it('三篇说明在无后端时互通', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('禁止外部请求'))
  await visit('/welcome')
  expect(screen.getByText('新手指南')).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByText('隐私说明')) })
  expect(screen.getByTestId('info-privacy')).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByText('使用约定')) })
  expect(screen.getByTestId('info-terms')).toBeDefined()
  expect(fetch).not.toHaveBeenCalled()
})
