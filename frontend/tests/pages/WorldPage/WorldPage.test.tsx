// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as socket from '@/apis/realtime/openWorldSocket'
import { EventSchema } from '@/apis/realtime/objects/Event'
import type { ServerFrame } from '@/apis/realtime/objects/apiTypes/ServerFrame'
import type { ClientFrame } from '@/apis/realtime/objects/apiTypes/ClientFrame'
import { CreateCircleAPI } from '@/apis/social/circles/CreateCircleAPI'
import { EnterWorldAPI } from '@/apis/world/campus/EnterWorldAPI'
import { LogoutAPI } from '@/apis/identity/sessions/LogoutAPI'
import { GetAtlasAPI } from '@/apis/world/campus/GetAtlasAPI'
import { SetDelegationAPI } from '@/apis/world/control/SetDelegationAPI'
import { AtlasSnapshotSchema } from '@/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import { AgentGateSchema } from '@/apis/world/objects/control/AgentGate'
import { setSession } from '@/app/session/sessionStore'
import { resetChat } from '@/features/chat/chatStore'
import { resetLiveWorld } from '@/features/world/stores/liveWorldStore'
import { setWorldInfo } from '@/features/world/stores/worldStore'
import WorldPage from '@/pages/WorldPage'
import { usePilotMovement } from '@/pages/WorldPage/hooks/control/usePilotMovement'
import { resetSeat } from '@/pages/WorldPage/hooks/control/useSeatRecovery'
import type { WorldViewport } from '@/pages/WorldPage/components/WorldViewport'
import { fixtures } from '../../apis/samples'
import { gate, grid, info, nextLease, nextRevision, revision, rules, self, signIn } from './worldFixtures'

// 保留页面装配、真实世界仓库、控制与转场 Hook。隔离画布和与本组测试无关的外部 I/O。
vi.mock('@/platform/art/resources', () => ({
  readAssets: () => null, refreshAssets: async () => ({ release: info.release }),
  subscribeAssets: () => () => undefined, registerAssetScenes: vi.fn()
}))
vi.mock('@/features/world/hooks/useLoadWorldInfo', () => ({ useLoadWorldInfo: vi.fn() }))
vi.mock('@/features/profile/usePlayerNames', () => ({ usePlayerNames: vi.fn() }))
vi.mock('@/features/social/InviteFriend', () => ({ InviteFriend: () => null }))
vi.mock('@/features/social/hooks/useSocialSync', () => ({ useSocialSync: () => vi.fn() }))
vi.mock('@/features/agent/useLoadAsks', () => ({ useLoadAsks: vi.fn() }))
vi.mock('@/features/chat/hooks/useConversation', () => ({ useConversation: () => ({ refreshHistory: vi.fn() }) }))
vi.mock('@/features/chat/ChatDock', () => ({ ChatDock: () => <aside data-testid="chat" /> }))
vi.mock('@/pages/WorldPage/hooks/useNearbyCircles', () => ({ useNearbyCircles: () => vi.fn() }))
vi.mock('@/pages/WorldPage/hooks/useCrowds', () => ({ useCrowds: () => ({ snapshot: { kind: 'idle' } }) }))
vi.mock('@/pages/WorldPage/hooks/useTerrainGrid', () => ({
  useTerrainGrid: () => ({ kind: 'ready', grid, art: null, warning: null })
}))
vi.mock('@/pages/WorldPage/components/CampusAtlas/atlasArt', () => ({
  useAtlasArt: () => ({ data: null, failed: false, reload: vi.fn() })
}))
vi.mock('@/pages/WorldPage/components/MinimapCorner', () => ({ MinimapCorner: () => null }))
vi.mock('@/pages/WorldPage/components/WorldViewport', () => ({
  WorldViewport: ({ grid, control, suspended, send }: React.ComponentProps<typeof WorldViewport>) => {
    usePilotMovement(grid, rules, control.canMove, suspended, send)
    return <div data-testid="scene" />
  }
}))

const atlasGate = AgentGateSchema.parse({
  presence: { delegation: 'Human', revision: nextRevision, worldPages: 1 },
  blockers: ['AgentOffline', 'HumanControl']
})
const snapshot = AtlasSnapshotSchema.parse({
  sampledAt: fixtures.at, mp: 79, revision: nextRevision,
  zones: [{ zoneId: grid.zoneId, name: '图书馆', online: 2, capacity: 20, isOpen: true }]
})
beforeEach(() => {
  vi.stubGlobal('HTMLDialogElement', window.HTMLDialogElement)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true }
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.open = false }
  })
  vi.spyOn(GetAtlasAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: snapshot })
  setWorldInfo(info)
})
afterEach(() => {
  cleanup()
  resetLiveWorld()
  resetSeat()
  resetChat()
  setSession({ kind: 'anonymous' })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setup() {
  const sent: ClientFrame[] = []
  const close = vi.fn()
  let frame: (event: ServerFrame) => void = () => { throw new Error('连接尚未建立') }
  let disconnect: () => void = () => { throw new Error('连接尚未建立') }
  let retry: () => void = () => { throw new Error('连接尚未建立') }
  const open = vi.spyOn(socket, 'openWorldSocket').mockImplementation(options => {
    options.onState({ kind: 'connecting', attempt: 0 })
    frame = options.onFrame
    disconnect = () => options.onState({ kind: 'lost', retryInMs: 1000 })
    retry = () => options.onState({ kind: 'connecting', attempt: 1 })
    return { view: 'world', close, reconnect: vi.fn(), send(value) { sent.push(value); return true } }
  })
  const view = render(<MemoryRouter><WorldPage /></MemoryRouter>)
  return {
    sent, open, close, view,
    receive: (event: ServerFrame) => act(async () => { frame(event) }),
    disconnect: () => act(() => { disconnect() }),
    retry: () => act(() => { retry() })
  }
}

export async function checkWorldModes() {
  const enter = vi.spyOn(EnterWorldAPI.prototype, 'send')
  setSession({ kind: 'loading' })
  const page = setup()
  expect(screen.getByText('正在连接校园…')).toBeTruthy()
  expect(page.open).not.toHaveBeenCalled()
  await act(async () => signIn())
  expect(page.open).toHaveBeenCalledOnce()
  await page.receive({ kind: 'Welcome', role: 'Occupied', gate, info })
  expect(screen.queryByTestId('scene')).toBeNull()
  expect(screen.queryByTestId('chat')).toBeNull()
  const takeOver = screen.getByTestId('take-over')
  fireEvent.click(takeOver)
  fireEvent.click(takeOver)
  fireEvent.keyDown(window, { code: 'KeyD' })
  expect(page.sent).toEqual([{ kind: 'TakeOver' }])
  await page.receive({ kind: 'RoleChanged', role: 'Pilot', lease: nextLease })
  expect(screen.getByText('正在确认角色位置…')).toBeTruthy()
  expect(screen.queryByTestId('scene')).toBeNull()
  await page.receive({ kind: 'Status', revision: nextRevision, self })
  expect(screen.queryByTestId('scene')).toBeNull()
  await page.receive({ kind: 'Status', revision, self })
  expect(screen.getByTestId('hud-tile').textContent).toBe('(5, 5)')
  expect(screen.getByTestId('scene')).toBeTruthy()
  fireEvent.keyDown(window, { code: 'KeyD' })
  expect(page.sent.at(-1)).toMatchObject({ kind: 'Walk', input: { seq: 1 } })
  await page.receive({ kind: 'GateChanged', gate: atlasGate })
  expect(screen.queryByTestId('hud-tile')).toBeNull()
  expect(screen.queryByTestId('scene')).toBeNull()
  expect(screen.getByTestId('campus-atlas')).toBeTruthy()
  expect(screen.getByTestId('mp-value').textContent).toBe('79/100')
  expect(screen.getAllByTestId('chat')).toHaveLength(1)
  expect(enter).not.toHaveBeenCalled()
  page.disconnect()
  expect(screen.getByText(/正在重连/)).toBeTruthy()
  fireEvent.keyDown(window, { code: 'KeyW' })
  expect(page.sent).toHaveLength(2)
  page.view.unmount()
  expect(page.close).toHaveBeenCalledOnce()
  expect(document.body.style.overflow).toBe('')
}
it('加载、占用、取得主控、离场与断线只保留允许的区域和键盘响应', checkWorldModes)

it('点地走路换版本号和短暂断线都不拆掉场景，期间不接受操作', async () => {
  signIn()
  const page = setup()
  await act(async () => {})
  await page.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  await page.receive({ kind: 'Status', revision, self })
  const scene = screen.getByTestId('scene')
  await page.receive({ kind: 'GateChanged', gate: { ...gate, presence: { ...gate.presence, revision: nextRevision } } })
  expect(screen.getByTestId('scene')).toBe(scene)
  fireEvent.keyDown(window, { code: 'KeyD' })
  fireEvent.keyUp(window, { code: 'KeyD' })
  expect(page.sent).toEqual([])
  await page.receive({ kind: 'Status', revision: nextRevision, self })
  expect(screen.getByTestId('scene')).toBe(scene)
  page.disconnect()
  expect(screen.getByTestId('scene')).toBe(scene)
  expect(screen.getByText(/正在重连/)).toBeTruthy()
  fireEvent.keyDown(window, { code: 'KeyD' })
  expect(page.sent).toEqual([])
})

it('画圈填到一半断线，窗口和圈名都保留，恢复前不能提交', async () => {
  signIn()
  const page = setup()
  await act(async () => {})
  await page.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  await page.receive({ kind: 'Status', revision, self })
  fireEvent.click(screen.getByTestId('circle-draw'))
  const field = screen.getByTestId('circle-name-input')
  fireEvent.change(field, { target: { value: '午后散步' } })
  const confirm = screen.getByTestId('circle-draw-confirm')
  expect(confirm.hasAttribute('disabled')).toBe(false)
  expect(screen.getByTestId('circle-around').textContent).toContain('没有别人')
  const create = vi.spyOn(CreateCircleAPI.prototype, 'send')
  page.disconnect()
  expect(screen.queryByTestId('circle-around')).toBeNull()
  expect(screen.getByTestId('circle-name-input')).toBe(field)
  expect(confirm.hasAttribute('disabled')).toBe(true)
  fireEvent.submit(field)
  expect(create).not.toHaveBeenCalled()
  page.retry()
  await page.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  await page.receive({ kind: 'Status', revision, self })
  expect(screen.getByTestId('circle-name-input')).toBe(field)
  expect(field).toHaveProperty('value', '午后散步')
  expect(confirm.hasAttribute('disabled')).toBe(false)
})

it('触屏误碰登出不会立刻退出，再点一下才登出；鼠标仍是一下', async () => {
  const send = vi.spyOn(LogoutAPI.prototype, 'send').mockResolvedValue({ kind: 'failed', failure: { kind: 'command', error: { kind: 'RateLimited', retryAfterMs: 1 } } })
  signIn()
  setup()
  await act(async () => {})
  await act(async () => { fireEvent.click(screen.getByTestId('hud-logout')) })
  expect(send).toHaveBeenCalledTimes(1)
  cleanup()
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} }))
  try {
    signIn()
    setup()
    await act(async () => {})
    const button = screen.getByTestId('hud-logout')
    await act(async () => { fireEvent.click(button) })
    expect(send).toHaveBeenCalledTimes(1)
    expect(button.textContent).toBe('再点一下')
    await act(async () => { fireEvent.click(button) })
    expect(send).toHaveBeenCalledTimes(2)
    cleanup()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('附近没人时点搭话会说明怎么做，不打开空名单', async () => {
  signIn()
  const page = setup()
  await act(async () => {})
  await page.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  await page.receive({ kind: 'Status', revision, self })
  const greet = screen.getByTestId('acquaint-button')
  expect(greet.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(greet)
  expect(screen.getByTestId('acquaint-hint').textContent).toContain('附近还没有人')
  expect(screen.queryByTestId('acquaint-picker')).toBeNull()
})

it('托管角色被驱赶回总图时说明缘由，再次进园后不再提起', async () => {
  signIn()
  const page = setup()
  await act(async () => {})
  const hit = (hp: number, target = self.avatar.accountId): ServerFrame => ({ kind: 'Relay', event: EventSchema.parse({
    kind: 'World', event: { kind: 'Repelled', by: fixtures.b, target, hp }
  }) })
  await page.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  await page.receive({ kind: 'Status', revision, self })
  // 还有 HP，或被赶走的是别人，都与我无关。
  await page.receive(hit(25))
  await page.receive({ kind: 'Relay', event: EventSchema.parse({
    kind: 'World', event: { kind: 'Repelled', by: self.avatar.accountId, target: fixtures.b, hp: 0 }
  }) })
  await page.receive({ kind: 'GateChanged', gate: atlasGate })
  expect(screen.getByTestId('campus-atlas')).toBeTruthy()
  expect(screen.queryByTestId('knockout-notice')).toBeNull()
  await page.receive(hit(0))
  expect(screen.getByTestId('knockout-notice').textContent).toContain('被人驱赶')
  await page.receive({ kind: 'GateChanged', gate })
  await page.receive({ kind: 'Status', revision, self })
  await page.receive({ kind: 'GateChanged', gate: atlasGate })
  expect(screen.queryByTestId('knockout-notice')).toBeNull()
})

const both = { ...gate, presence: { ...gate.presence, worldPages: 2 } }

it('从聊天页回来时遇到自己留下的旧连接，自动收回操控，不弹出占用提示', async () => {
  signIn()
  const first = setup()
  await act(async () => {})
  await first.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  first.view.unmount()
  const back = setup()
  await act(async () => {})
  vi.useFakeTimers()
  try {
    await back.receive({ kind: 'Welcome', role: 'Occupied', gate: both, info })
    expect(screen.queryByTestId('occupied-notice')).toBeNull()
    expect(screen.getByText('正在恢复操控…')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(1000) })
    expect(back.sent).toEqual([{ kind: 'TakeOver' }])
  } finally { vi.useRealTimers() }
})

it('真有别的窗口时仍由玩家决定：在线被接管、离开过久、窗口多于两个', async () => {
  signIn()
  const first = setup()
  await act(async () => {})
  await first.receive({ kind: 'Welcome', role: 'Pilot', lease: nextLease, gate, info })
  await first.receive({ kind: 'RoleChanged', role: 'Occupied' })
  expect(screen.getByTestId('occupied-notice')).toBeTruthy()
  await first.receive({ kind: 'RoleChanged', role: 'Pilot', lease: nextLease })
  first.view.unmount()
  const crowded = setup()
  await act(async () => {})
  await crowded.receive({ kind: 'Welcome', role: 'Occupied', info,
    gate: { ...gate, presence: { ...gate.presence, worldPages: 3 } } })
  expect(screen.getByTestId('occupied-notice')).toBeTruthy()
  crowded.view.unmount()
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + rules.connectionTimeoutSec * 1000 + 5000)
  const late = setup()
  await act(async () => {})
  await late.receive({ kind: 'Welcome', role: 'Occupied', gate: both, info })
  expect(screen.getByTestId('occupied-notice')).toBeTruthy()
  expect([...first.sent, ...crowded.sent, ...late.sent]).toEqual([])
})

it('游客仅可预览地图和进入登录入口，不能触发提交或连接', async () => {
  setSession({ kind: 'anonymous' })
  const page = setup()
  await act(async () => {})
  expect(screen.getByText('校园预览')).toBeTruthy()
  expect(screen.getByTestId('hud-login-link').getAttribute('href')).toBe('/login')
  expect(screen.queryByTestId('action-bar')).toBeNull()
  expect(page.open).not.toHaveBeenCalled()
})

it('观察托管角色时显示生命值和临时接管入口，提交期间两项切换互斥', async () => {
  signIn()
  const page = setup()
  await act(async () => {})
  const agent = AgentGateSchema.parse({
    presence: { ...gate.presence, delegation: 'Agent', agentLastSeen: fixtures.at }, blockers: []
  })
  await page.receive({ kind: 'Welcome', role: 'Monitor', gate: agent, info })
  await page.receive({ kind: 'Status', revision, self: {
    ...self, avatar: { ...self.avatar, controller: { kind: 'Agent', hp: rules.hpMax } }
  } })
  expect(screen.getByTestId('hp-bar').getAttribute('aria-valuenow')).toBe(String(rules.hpMax))
  expect(screen.getByTestId('open-map').hasAttribute('disabled')).toBe(true)
  expect(screen.getByTestId('circle-draw').hasAttribute('disabled')).toBe(false)
  const change = vi.spyOn(SetDelegationAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: agent })
  await act(async () => {
    fireEvent.click(screen.getByTestId('takeover'))
    fireEvent.click(screen.getByTestId('delegation-toggle'))
  })
  expect(change).toHaveBeenCalledOnce()
  fireEvent.keyDown(window, { code: 'KeyD' })
  expect(page.sent).toEqual([])
})
