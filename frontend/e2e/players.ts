import { expect, test, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test'
import type { PilotLeaseId } from '../src/apis/realtime/objects/PilotLeaseId'
import type { TabRole } from '../src/apis/realtime/objects/TabRole'
import { ClientFrameSchema, type ClientFrame } from '../src/apis/realtime/objects/apiTypes/ClientFrame'
import { ServerFrameSchema, type ServerFrame } from '../src/apis/realtime/objects/apiTypes/ServerFrame'
import { parseStrictJson } from '../src/platform/http/parseStrictJson'
import { api, credentials, status } from './http'
import { base, frontend } from './local'

export type Fixture = { browser: Browser; baseURL: string | undefined }
type Role = TabRole | 'Disconnected'
type Status = Extract<ServerFrame, { kind: 'Status' }>
type Welcome = Extract<ServerFrame, { kind: 'Welcome' }>
type Roster = Extract<ServerFrame, { kind: 'Roster' }>

class Observation {
  role: Role = 'Disconnected'
  lease: PilotLeaseId | undefined
  welcome: Welcome | undefined
  status: Status | undefined
  roster: Roster | undefined
  generation = 0
  term = 0
  readonly requests = new Map<string, number>()
  readonly errors = new Set<string>()
  readonly relays: string[] = []
  readonly sent: ClientFrame[] = []
  readonly updates: Status[] = []

  clear() {
    this.role = 'Disconnected'
    this.lease = undefined
    this.welcome = undefined
    this.status = undefined
    this.roster = undefined
  }

  receive(frame: ServerFrame) {
    if (frame.kind === 'RoleChanged' || frame.kind === 'Welcome') {
      if (frame.kind === 'Welcome') this.welcome = frame
      if (frame.lease !== this.lease) this.term++
      this.lease = frame.lease
      this.role = frame.role
    } else if (frame.kind === 'Status') {
      this.updates.push(frame)
      this.status = frame
    } else if (frame.kind === 'Roster') {
      this.roster = frame
    } else if (frame.kind === 'Relay') {
      this.relays.push(frame.event.kind)
    } else if (frame.kind === 'GateChanged' && !frame.gate.presence.scene) {
      this.status = undefined
      this.roster = undefined
    }
  }

  count(path: string) {
    return this.requests.get('/api/v1/' + path) ?? 0
  }
}

const observers = new WeakMap<Page, Observation>()

export function observe(page: Page): Observation {
  const observer = observers.get(page)
  if (!observer) throw new Error('尚未开始监听该页面')
  return observer
}

export function requireValue<T>(value: T | undefined, message = '缺少测试参与者'): T {
  if (value === undefined) throw new Error(message)
  return value
}

export function pilot(page: Page) {
  return requireValue(observe(page).lease, '当前页面没有操控权')
}

export function current(page: Page) {
  return requireValue(observe(page).status, '尚未收到位置')
}

function listen(page: Page) {
  const state = new Observation()
  observers.set(page, state)
  page.on('pageerror', err => state.errors.add(err.name))
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/')) state.requests.set(path, (state.requests.get(path) ?? 0) + 1)
  })
  page.on('response', response => {
    if (response.status() >= 500) state.errors.add('HTTP ' + response.status())
  })
  page.on('websocket', socket => {
    if (!new URL(socket.url()).pathname.startsWith('/ws')) return
    const generation = ++state.generation
    state.clear()
    socket.on('framereceived', ({ payload }) => {
      if (generation !== state.generation) return
      try {
        state.receive(ServerFrameSchema.parse(parseStrictJson(payload.toString())))
      } catch {
        state.errors.add('ServerFrame')
      }
    })
    socket.on('framesent', ({ payload }) => {
      if (generation !== state.generation) return
      try {
        state.sent.push(ClientFrameSchema.parse(parseStrictJson(payload.toString())))
      } catch {
        state.errors.add('ClientFrame')
      }
    })
    socket.on('close', () => {
      if (generation === state.generation) state.clear()
    })
  })
  return state
}

export async function waitForRole(page: Page, role: TabRole) {
  const state = observe(page)
  await expect.poll(() => state.welcome && state.role).toBe(role)
  expect(Boolean(state.lease)).toBe(role === 'Pilot')
}

// Chromium 离线模拟会拒绝后续请求，却可能保留现有 TCP。关闭本页真实连接，
// 保留原文档及聊天状态，让应用自己的重连逻辑恢复。Vite 的热更新连接不受影响。
export async function disconnected(page: Page, during: () => Promise<void>) {
  const context = page.context()
  const session = await context.newCDPSession(page)
  const state = observe(page)
  const before = state.generation
  try {
    const prototype = await session.send('Runtime.evaluate', { expression: 'WebSocket.prototype' })
    const sockets = await session.send('Runtime.queryObjects', {
      prototypeObjectId: requireValue(prototype.result.objectId)
    })
    const closed = await session.send('Runtime.callFunctionOn', {
      objectId: requireValue(sockets.objects.objectId),
      functionDeclaration: `function () {
        const live = this.filter(s => s.readyState === WebSocket.OPEN && new URL(s.url).pathname === '/ws')
        live.forEach(s => s.close())
        return live.length
      }`,
      returnByValue: true
    })
    expect(closed.result.value).toBe(1)
    await expect.poll(() => state.role, { timeout: 40_000, intervals: [50,100] }).toBe('Disconnected')
    await context.setOffline(true)
    expect(Boolean(state.lease)).toBe(false)
    await during()
  } finally {
    await context.setOffline(false)
    await session.detach()
  }
  await expect.poll(() => state.generation).toBeGreaterThan(before)
}

export async function navigate(page: Page, path: string, role?: TabRole) {
  const generation = observe(page).generation
  await page.goto(path)
  if (role) {
    await expect.poll(() => observe(page).generation).toBeGreaterThan(generation)
    await waitForRole(page, role)
  }
}

// 关掉页面后，角色还会在原地留 45 秒。先离场，下一个测试才不会撞上这些人。
async function leave(context: BrowserContext, state: Observation) {
  if (!state.lease || !state.status) return
  await status(context, {
    operation: 'LeaveWorld', lease: state.lease, input: { expected: state.status.revision }
  }).catch(() => undefined)
}

export async function contexts(
  browser: Browser, baseURL: string | undefined, count: number,
  run: (contexts: readonly BrowserContext[]) => Promise<void>, options: BrowserContextOptions = {}
) {
  if (frontend(baseURL).origin !== base.origin) throw new Error('测试来源不一致')
  const all: BrowserContext[] = []
  const states: Observation[] = []
  const seats: { context: BrowserContext; state: Observation }[] = []
  try {
    for (let i = 0; i < count; i++) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
        deviceScaleFactor: 1, ...options, baseURL: base.origin
      })
      all.push(context)
      context.on('page', page => {
        const state = listen(page)
        states.push(state)
        seats.push({ context, state })
      })
    }
    await run(all)
    expect(states.flatMap(s => [...s.errors]), '页面、服务和协议异常').toEqual([])
  } catch (error) {
    await test.info().attach('状态', {
      contentType: 'application/json',
      body: JSON.stringify(states.map(s => ({
        role: s.role, connection: s.generation, term: s.term, lease: Boolean(s.lease),
        position: s.status?.self.avatar.tile, others: s.roster?.avatars.map(avatar => avatar.tile),
        errors: [...s.errors], frames: s.sent.length
      })))
    })
    throw error
  } finally {
    await Promise.all(seats.map(({ context, state }) => leave(context, state)))
    await Promise.all(all.map(context => context.close()))
  }
}

export async function register(context: BrowserContext) {
  const input = credentials()
  const actor = await api(context, { operation: 'Register', input })
  expect(actor.via).toBe('Human')
  expect(actor.account.handle === input.handle).toBe(true)
  return input
}

export async function withPlayers(
  browser: Browser, baseURL: string | undefined, count: number,
  run: (pages: readonly Page[]) => Promise<void>
) {
  await contexts(browser, baseURL, count, async contexts => {
    const pages = await Promise.all(contexts.map(async context => {
      await register(context)
      const page = await context.newPage()
      await navigate(page, '/', 'Pilot')
      expect(observe(page).welcome?.gate.presence.scene).toBeUndefined()
      return page
    }))
    await run(pages)
  })
}
