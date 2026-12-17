import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { LoginRequestSchema } from '../src/apis/identity/objects/apiTypes/LoginRequest'
import { api, credentials, status, submit } from './http'
import { contexts, navigate, observe, register, requireValue, waitForRole, withPlayers, type Fixture } from './players'
import { enter, meet, stepRight, teleport, tile, visibleTo } from './world'

async function login(page: Page, email: string, password: string, code: number) {
  await page.getByTestId('auth-email').fill(email)
  await page.getByTestId('auth-password').fill(password)
  await submit(page, 'Login', () => page.getByTestId('auth-submit').click(), code)
}

async function logout(page: Page) {
  await submit(page, 'Logout', () => page.getByTestId('hud-logout').click(), 204)
  await expect(page.getByTestId('hud-login-link')).toBeVisible()
  expect(await status(page.context(), { operation: 'GetMe' })).toBe(401)
}

async function session({ browser, baseURL }: Fixture) {
  await contexts(browser, baseURL, 1, async contexts => {
    const context = requireValue(contexts[0])
    const page = await context.newPage()
    const state = observe(page)
    await page.goto('/')
    await expect(page.getByTestId('hud-login-link')).toBeVisible({ timeout: 45_000 })
    expect(state.generation).toBe(0)
    const { handle, password, email } = credentials()
    await page.getByTestId('hud-register-link').click()
    await page.getByTestId('auth-email').fill(email)
    await expect(page.getByTestId('auth-password')).toHaveAttribute('type', 'password')
    await page.getByTestId('auth-password').fill(password)
    await page.getByTestId('auth-handle').fill(handle.toUpperCase())
    await page.getByTestId('auth-submit').click()
    await expect(page.getByTestId('field-error-handle')).toBeVisible()
    expect(state.count('identity/register')).toBe(0)
    await page.getByTestId('auth-handle').fill(handle)
    await submit(page, 'Register', () => page.getByTestId('auth-submit').click())
    expect(state.count('identity/register')).toBe(1)
    await waitForRole(page, 'Pilot')
    await expect(page.getByTestId('atlas-picture')).toBeVisible()
    expect(state.welcome?.gate.presence.scene).toBeUndefined()
    expect(state.count('world/enter')).toBe(0)
    expect((await api(context, { operation: 'GetAtlas' })).mp).toBe(state.welcome?.info.rules.mpMax)
    const generation = state.generation
    await page.reload()
    await expect.poll(() => state.generation).toBeGreaterThan(generation)
    await waitForRole(page, 'Pilot')
    await expect(page.getByTestId('session-label')).toHaveText(handle)
    await logout(page)
    await page.getByTestId('hud-login-link').click()
    await login(page, email, randomUUID(), 401)
    await expect(page.getByTestId('auth-error')).toContainText('邮箱或密码不正确')
    await login(page, email, password, 200)
    await waitForRole(page, 'Pilot')
    await expect(page.getByTestId('session-label')).toHaveText(handle)
  })
}

async function publicCard({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 2, async pages => {
    const owner = requireValue(pages[0])
    const visitor = requireValue(pages[1])
    const { account } = await api(owner.context(), { operation: 'GetMe' })
    const name = '夏日' + account.handle.slice(-6)
    await owner.goto('/me/card')
    for (const [key, value] of Object.entries({
      'display-name': name, bio: '雨后散步', tags: '摄影,园艺', college: '建筑学院', about: '每周在北门集合'
    })) await owner.getByTestId('card-' + key).fill(value)
    await submit(owner, 'PutCard', () => owner.getByTestId('card-save').click())
    await expect(owner.getByTestId('card-saved')).toBeVisible()
    await owner.reload()
    await expect(owner.getByTestId('card-display-name')).toHaveValue(name)
    await visitor.goto('/people')
    await visitor.getByTestId('directory-search').fill(name)
    const card = visitor.getByTestId('directory-card').filter({ hasText: name })
    await expect(card).toHaveCount(1)
    await expect(card).toContainText('摄影')
    await expect(card).not.toContainText(account.email)
    const read = () => api(visitor.context(), { operation: 'GetCard', input: { accountId: account.id } })
    const published = await read()
    expect(published.face).toMatchObject({ college: '建筑学院', tags: ['摄影', '园艺'], about: '每周在北门集合' })
    const before = observe(owner).count('profile/card')
    await owner.getByTestId('card-tags').fill('一,二,三,四,五,六,七,八,九')
    await owner.getByTestId('card-save').click()
    await expect(owner.getByTestId('card-field-error-tags')).toBeVisible()
    expect(observe(owner).count('profile/card')).toBe(before)
    expect(await read()).toEqual(published)
  })
}

async function community({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 2, async pages => {
    const viewer = requireValue(pages[0])
    const player = requireValue(pages[1])
    await meet(pages, 37, 52)
    await visibleTo(viewer, player)
    const crowd = async () => (await api(viewer.context(), { operation: 'GetCrowds' }))
      .crowds.reduce((sum, c) => sum + c.count, 0)
    const baseline = await crowd()
    expect(baseline).toBeGreaterThanOrEqual(2)
    for (const invisible of [true, false]) {
      await submit(player, 'SetVisibility', () => player.getByTestId('map-invisible').click())
      await expect.poll(crowd).toBe(baseline - Number(invisible))
      await visibleTo(viewer, player)
    }
    if (!await viewer.getByTestId('chat-global').isVisible()) await viewer.getByTestId('chat-toggle').click()
    await viewer.getByTestId('chat-global').click()
    await expect(viewer.getByTestId('global-input')).toBeDisabled()
    await expect(viewer.getByTestId('global-chat')).toContainText(/10\s*分钟|十分钟/)
    expect((await api(viewer.context(), { operation: 'GetGlobalChat', input: {} })).gate.kind).toBe('NewAccount')
  })
  await contexts(browser, baseURL, 1, async contexts => {
    const page = await requireValue(contexts[0]).newPage()
    for (const path of ['/welcome', '/privacy', '/terms']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page).toHaveURL(path)
    }
    expect(observe(page).generation).toBe(0)
  })
}

async function signOutOne({ browser, baseURL }: Fixture) {
  await contexts(browser, baseURL, 2, async contexts => {
    const a = requireValue(contexts[0])
    const b = requireValue(contexts[1])
    const { email, password } = await register(a)
    const first = await a.newPage()
    const second = await a.newPage()
    const other = await b.newPage()
    await navigate(first, '/', 'Pilot')
    await navigate(second, '/home', 'Monitor')
    await api(b, { operation: 'Login', input: LoginRequestSchema.parse({ email, password }) })
    await navigate(other, '/', 'Occupied')
    await logout(first)
    for (const old of [first, second]) await expect.poll(() => observe(old).role).toBe('Disconnected')
    // TabPolicy 在原主控退出后自动选举唯一剩余的世界页。
    // 两条旧连接的关闭通知和新租约分属不同连接，不能据前者推断按钮仍在。
    await waitForRole(other, 'Pilot')
    await expect(other.getByTestId('take-over')).toBeHidden()
    expect((await api(b, { operation: 'GetMe' })).account.email === email).toBe(true)
    const events = [observe(first).relays.length, observe(second).relays.length]
    await enter(other)
    await teleport(other, tile(45, 52))
    await stepRight(other)
    expect([observe(first).relays.length, observe(second).relays.length]).toEqual(events)
  })
}

test('预览、注册、刷新和登出', session)
test('发布名片并用另一账号查找', publicCard)
test('隐身、全服等待与帮助页', community)
test('独立登录后只退出一份会话', signOutOne)
