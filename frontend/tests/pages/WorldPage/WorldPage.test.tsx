// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as socket from '@/apis/realtime/openWorldSocket'
import type { ServerFrame } from '@/apis/realtime/objects/apiTypes/ServerFrame'
import type { ClientFrame } from '@/apis/realtime/objects/apiTypes/ClientFrame'
import { EnterWorldAPI } from '@/apis/world/campus/EnterWorldAPI'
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
  const open = vi.spyOn(socket, 'openWorldSocket').mockImplementation(options => {
    options.onState({ kind: 'connecting', attempt: 0 })
    frame = options.onFrame
    disconnect = () => options.onState({ kind: 'lost', retryInMs: 1000 })
    return { view: 'world', close, reconnect: vi.fn(), send(value) { sent.push(value); return true } }
  })
  const view = render(<MemoryRouter><WorldPage /></MemoryRouter>)
  return {
    sent, open, close, view,
    receive: (event: ServerFrame) => act(async () => { frame(event) }),
    disconnect: () => act(() => { disconnect() })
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
