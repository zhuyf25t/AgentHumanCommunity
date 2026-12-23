// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetCrowdsAPI } from '@/apis/community/crowds/GetCrowdsAPI'
import { SetVisibilityAPI } from '@/apis/community/crowds/SetVisibilityAPI'
import { CrowdMapSchema, type CrowdMap } from '@/apis/community/objects/apiTypes/CrowdMap'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { PilotLeaseIdSchema } from '@/apis/realtime/objects/PilotLeaseId'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { GetAtlasAPI } from '@/apis/world/campus/GetAtlasAPI'
import { GameRulesSchema } from '@/apis/world/objects/GameRules'
import { WorldRevisionSchema } from '@/apis/world/objects/WorldRevision'
import { AtlasSnapshotSchema, type AtlasSnapshot } from '@/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import { SceneIdSchema, type SceneId } from '@/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from '@/apis/world/objects/campus/ZoneId'
import type { LiveWorld } from '@/features/world/objects/LiveWorld'
import { CampusAtlas } from '@/pages/WorldPage/components/CampusAtlas'
import { loadAtlasArt, RegionsSchema } from '@/pages/WorldPage/components/CampusAtlas/atlasArt'
import { CARD_WIDTH, cardPlace, mapBox, zoneSpot } from '@/pages/WorldPage/components/CampusAtlas/atlasLayout'
import { useCampusAtlas } from '@/pages/WorldPage/components/CampusAtlas/useCampusAtlas'
import { worldControl } from '@/pages/WorldPage/functions/control/worldControl'
import type { TravelController } from '@/pages/WorldPage/hooks/travel/useTravel'
import { useCrowds } from '@/pages/WorldPage/hooks/useCrowds'
import type { Outcome } from '@/platform/http/Outcome'
import { fixtures } from '../../apis/samples'

const release = ReleaseIdSchema.parse('rel-' + '2'.repeat(64))
const revision = WorldRevisionSchema.parse(fixtures.revision)
const owner = AccountIdSchema.parse(fixtures.a)
const rules = GameRulesSchema.parse(fixtures.rules)
const scene = SceneIdSchema.parse('outside')
const id = ZoneIdSchema.parse('open')
const atlas = AtlasSnapshotSchema.parse({
  sampledAt: fixtures.at, revision, mp: 20,
  zones: [
    { zoneId: 'closed', name: '同名', online: 0, capacity: 100, isOpen: false },
    { zoneId: 'full', name: '已满区', online: 100, capacity: 100, isOpen: true },
    { zoneId: id, name: '同名', online: 1, capacity: 100, isOpen: true }
  ]
})
const area = {
  width: 100, height: 120,
  regions: [{ zoneId: id, polygon: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 30 }] }]
}

function pilot(location?: SceneId): LiveWorld {
  return {
    accountId: owner,
    connection: { kind: 'live', view: 'world', role: 'Pilot' },
    lease: PilotLeaseIdSchema.parse(fixtures.b),
    gate: {
      presence: { delegation: 'Human', revision, worldPages: 1, ...(location ? { scene: location } : {}) },
      blockers: ['AgentOffline', 'HumanControl']
    },
    self: null,
    others: new Map(),
    resolvedThrough: null
  }
}

let live: LiveWorld
const subscribers = new Set<() => void>()
const image = new Image()
const index = { release }
const getImage = vi.fn(async () => image)
vi.mock('@/platform/art/resources', () => ({
  subscribeAssets(listener: () => void) {
    subscribers.add(listener)
    return () => { subscribers.delete(listener) }
  },
  readAssets: () => index,
  assetImage: () => getImage(),
  assetText: async () => JSON.stringify(area)
}))
vi.mock('@/features/world/stores/liveWorldStore', () => ({
  getLiveWorldSnap: () => live,
  useLiveWorldSelect: <T,>(selector: (value: LiveWorld) => T) => selector(live)
}))
vi.mock('@/features/world/stores/worldStore', () => ({ getWorldInfoSnap: () => ({ rules }) }))
vi.mock('@/app/session/sessionStore', () => ({
  isAccount: (value: string) => value === owner,
  getSessionVersion: () => 1,
  onSessionChange: () => vi.fn(),
  useSessionLapsed: () => false,
  expireSession: vi.fn(() => false)
}))

function deferred<T>() {
  let complete: (value: T) => void
  const promise = new Promise<T>(resolve => { complete = resolve })
  return { promise, resolve: (value: T) => complete(value) }
}

beforeEach(() => {
  live = pilot()
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: 100 },
    naturalHeight: { configurable: true, value: 120 }
  })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true, value: () => ({ drawImage: vi.fn() })
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  subscribers.clear()
})

it('严格验证总图尺寸、越界顶点、片区编号和图片自然宽度', async () => {
  expect(RegionsSchema.safeParse(area).success).toBe(true)
  expect(RegionsSchema.safeParse({ ...area, width: 20 }).success).toBe(false)
  expect(RegionsSchema.safeParse({ ...area, regions: [...area.regions, ...area.regions] }).success).toBe(false)
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 99 })
  await expect(loadAtlasArt(release, new AbortController().signal)).rejects.toThrow('尺寸')
})

it('同名两区按 ID 分别选择，维护、满员、旁观和余额不足禁用确认，点击轮廓不扣费', async () => {
  const enter = vi.fn()
  const refresh = vi.fn()
  const screen = render(<CampusAtlas kind="select" snapshot={atlas} rules={rules} refresh={refresh} enter={enter} />)
  await screen.findByTestId('atlas-region-open')
  expect(screen.queryByTestId('atlas-confirm')).toBeNull()
  // closed、full 在底图里没有轮廓，仍须能选到。
  for (const zone of ['closed', 'full']) {
    fireEvent.click(screen.getByTestId('atlas-zone-' + zone))
    expect(screen.getByTestId('atlas-confirm').hasAttribute('disabled')).toBe(true)
  }
  fireEvent.click(screen.getByTestId('atlas-region-open'))
  const confirm = screen.getByTestId('atlas-confirm')
  expect(confirm.hasAttribute('disabled')).toBe(false)
  expect(enter).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  expect(enter).toHaveBeenCalledWith(id)
  screen.rerender(<CampusAtlas kind="select" snapshot={atlas} rules={rules} refresh={refresh} enter={null} />)
  expect(confirm.hasAttribute('disabled')).toBe(true)
  const insufficient = AtlasSnapshotSchema.parse({ ...atlas, mp: 19.99 })
  screen.rerender(<CampusAtlas kind="select" snapshot={insufficient} rules={rules} refresh={refresh} enter={enter} />)
  expect(confirm.hasAttribute('disabled')).toBe(true)
  expect(screen.getByText('MP 不足')).toBeTruthy()
  fireEvent.click(screen.getByText('刷新人数'))
  expect(refresh).toHaveBeenCalledOnce()
})

it('余额不够时说明还要等几秒，到时自己刷新一次', async () => {
  const refresh = vi.fn()
  const low = AtlasSnapshotSchema.parse({ ...atlas, mp: 12 })
  const slow = { ...rules, mpRegenPerSec: 4 }
  const screen = render(<CampusAtlas kind="select" snapshot={atlas} rules={slow} refresh={refresh} enter={vi.fn()} />)
  fireEvent.click(await screen.findByTestId('atlas-region-open'))
  vi.useFakeTimers()
  try {
    screen.rerender(<CampusAtlas kind="select" snapshot={low} rules={slow} refresh={refresh} enter={vi.fn()} />)
    expect(screen.getByTestId('atlas-selection').textContent).toContain('约 ' + Math.ceil((slow.entryCost - 12) / 4) + ' 秒后够用')
    vi.advanceTimersByTime(60_000)
    expect(refresh).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('图上每个片区都是带名字、状态和人数的按钮，选中后焦点进卡片，Esc 关闭并还回焦点', async () => {
  const enter = vi.fn()
  const screen = render(<CampusAtlas kind="select" snapshot={atlas} rules={rules} refresh={vi.fn()} enter={enter} />)
  const pin = await screen.findByRole('button', { name: '同名，开放，1/100 人' })
  expect(pin.getAttribute('data-testid')).toBe('atlas-zone-open')
  fireEvent.click(pin)
  expect(pin.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(screen.getByRole('dialog', { name: '进入同名' }))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByTestId('atlas-selection')).toBeNull()
  expect(document.activeElement).toBe(pin)
  expect(enter).not.toHaveBeenCalled()
})

it('进入卡片留在区域内且不盖住所选片区，标牌落在片区上沿', () => {
  const picture = { width: 2192, height: 2416 }
  const polygon = [{ x: 1124, y: 505 }, { x: 2000, y: 505 }, { x: 2000, y: 1156 }, { x: 1124, y: 1156 }]
  const spot = zoneSpot(polygon, picture)
  expect(spot.pin.y * picture.height).toBeLessThan(505 + 0.16 * (1156 - 505))
  for (const [width, height] of [[2536, 1340], [1342, 672], [976, 544], [820, 294]] satisfies [number, number][]) {
    const box = mapBox({ width, height }, picture)
    const place = cardPlace({ width, height }, box, spot)
    if (place.kind !== 'beside') throw new Error('宽屏应贴在片区侧面')
    expect(box.left).toBeGreaterThanOrEqual(300)
    expect(place.left).toBeGreaterThanOrEqual(0)
    expect(place.left + CARD_WIDTH).toBeLessThanOrEqual(width)
    if (place.side === 'right') expect(place.left).toBeGreaterThan(box.left + spot.right * box.width)
    else expect(place.left + CARD_WIDTH).toBeLessThan(box.left + spot.left * box.width)
  }
  expect(cardPlace({ width: 366, height: 580 }, mapBox({ width: 366, height: 580 }, picture), spot).kind).toBe('bottom')
})

it('矮横屏上进入卡片不压玩家卡片，停到地图右边的空地', () => {
  const size = { width: 2192, height: 2416 }
  const area = { width: 820, height: 294 }
  const box = mapBox(area, size)
  const at = (left: number, top: number, right: number, bottom: number) =>
    zoneSpot([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }], size)
  const place = cardPlace(area, box, at(700, 850, 1140, 1300), [at(1440, 505, 2000, 1156), at(340, 1100, 700, 1530)])
  if (place.kind !== 'beside') throw new Error('宽屏应贴在片区侧面')
  expect(place.side).toBe('right')
  expect(place.left).toBeGreaterThanOrEqual(300)
  expect(place.left + CARD_WIDTH).toBeLessThanOrEqual(area.width)
})

it('更窄的矮横屏上哪边都躲不开玩家卡片时，换紧凑卡片停到它下面', () => {
  const picture = { width: 2192, height: 2416 }
  const spot = zoneSpot([{ x: 700, y: 850 }, { x: 1140, y: 850 }, { x: 1140, y: 1300 }, { x: 700, y: 1300 }], picture)
  const width = (area: { width: number; height: number }) => {
    const box = mapBox(area, picture)
    const place = cardPlace(area, box, spot)
    if (place.kind !== 'under') throw new Error('应停在玩家卡片下面')
    expect(place.width).toBeLessThan(box.left)
    return place.width
  }
  expect(width({ width: 616, height: 264 })).toBe(CARD_WIDTH)
  // 最矮的横屏上再收窄，插进操作栏左边。
  expect(width({ width: 544, height: 224 })).toBeLessThan(200)
  // 玩家卡片下面也放不下时，仍贴着片区。
  const tight = { width: 616, height: 190 }
  expect(cardPlace(tight, mapBox(tight, picture), spot).kind).toBe('beside')
})

it('进入卡片让开旁边开放片区的地名，让不开时仍贴着选中的片区', () => {
  const size = { width: 1000, height: 1000 }
  const box = mapBox({ width: 1600, height: 1000 }, size)
  const at = (left: number, top: number, right: number, bottom: number) =>
    zoneSpot([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }], size)
  const chosen = at(300, 400, 450, 560)
  const area = { width: 1600, height: 1000 }
  const alone = cardPlace(area, box, chosen)
  const above = at(520, 300, 680, 460)
  const moved = cardPlace(area, box, chosen, [above])
  if (alone.kind !== 'beside' || moved.kind !== 'beside') throw new Error('宽屏应贴在片区侧面')
  expect(alone.side).toBe('right')
  // 片区中线在 480，卡片常态高 152，对中就是 404。
  expect(alone.top).toBeCloseTo(404)
  expect(moved.side).toBe('right')
  expect(moved.top).toBeGreaterThan(alone.top)
  const around = cardPlace(area, box, chosen, [above, at(520, 480, 680, 620)])
  if (around.kind !== 'beside') throw new Error('宽屏应贴在片区侧面')
  expect(around.side).toBe('left')
  // 靠近右上角的片区：往上挪会压住刷新按钮，往下挪会压住别的片区，于是换到左侧。
  const corner = cardPlace(area, box, at(600, 20, 700, 200), [at(740, 140, 990, 360)])
  if (corner.kind !== 'beside') throw new Error('宽屏应贴在片区侧面')
  expect(corner.side).toBe('left')
})

it('底图失败仍可用片区列表选择，预览不显示人数和入口', async () => {
  getImage.mockRejectedValueOnce(new Error('无法加载'))
  const enter = vi.fn()
  const screen = render(<CampusAtlas kind="select" snapshot={atlas} rules={rules} refresh={vi.fn()} enter={enter} />)
  expect(await screen.findByText('校园底图暂时不可用')).toBeTruthy()
  expect(screen.getByRole('group', { name: '片区列表' })).toBeTruthy()
  fireEvent.click(screen.getByTestId('atlas-zone-open'))
  fireEvent.click(screen.getByTestId('atlas-confirm'))
  expect(enter).toHaveBeenCalledOnce()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true }
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.open = false }
  })
  const close = vi.fn()
  screen.rerender(<CampusAtlas kind="preview" close={close} />)
  expect(await screen.findByTestId('atlas-picture')).toBeTruthy()
  expect(screen.queryByTestId('atlas-region-open')).toBeNull()
  expect(screen.queryByTestId('atlas-confirm')).toBeNull()
  expect(screen.queryByText(/余额/)).toBeNull()
  fireEvent.click(screen.getByText('关闭预览'))
  expect(close).toHaveBeenCalledOnce()
})

it('进入前复核快照，收到同一发行号也刷新，入区后旧读取不能回填，离区单独确认', async () => {
  const slow = deferred<Outcome<AtlasSnapshot>>()
  const get = vi.spyOn(GetAtlasAPI.prototype, 'send')
    .mockResolvedValueOnce({ kind: 'succeeded', result: atlas }).mockReturnValueOnce(slow.promise)
  const submit = vi.fn<TravelController['submit']>().mockResolvedValue(undefined)
  const useAtlas = () => useCampusAtlas(live, worldControl(live, Date.now()), { state: { kind: 'idle' }, submit })
  const { result, rerender } = renderHook(useAtlas)
  await waitFor(() => expect(result.current.atlas.kind).toBe('ready'))
  const first = result.current
  await first.enter(ZoneIdSchema.parse('closed'))
  await first.enter(ZoneIdSchema.parse('full'))
  expect(submit).not.toHaveBeenCalled()
  await first.enter(id)
  expect(submit).toHaveBeenCalledOnce()
  const call = submit.mock.calls[0]
  expect(call?.[0].target).toEqual({ kind: 'enter', zoneId: id })
  expect(call?.[1](live)).toBe(true)
  act(() => { for (const notify of subscribers) notify() })
  expect(result.current.atlas.kind).toBe('ready')
  expect(result.current.refreshState.kind).toBe('submitting')
  expect(call?.[1](live)).toBe(false)
  await first.enter(id)
  expect(submit).toHaveBeenCalledOnce()
  live = pilot(scene)
  rerender()
  expect(result.current.atlas.kind).toBe('idle')
  await act(async () => { slow.resolve({ kind: 'succeeded', result: atlas }); await slow.promise })
  expect(result.current.atlas.kind).toBe('idle')
  await result.current.leave()
  expect(submit.mock.calls[1]?.[0].target.kind).toBe('leave')
  expect(get).toHaveBeenCalledTimes(2)
  expect(subscribers.size).toBe(0)
})

it('人群刷新被限流时保留上次的标记，其他失败照实提示', async () => {
  live = pilot(scene)
  const known = CrowdMapSchema.parse({ scene, invisible: true, crowds: [] })
  const get = vi.spyOn(GetCrowdsAPI.prototype, 'send')
    .mockResolvedValueOnce({ kind: 'succeeded', result: known })
    .mockResolvedValueOnce({ kind: 'failed', failure: { kind: 'command', error: { kind: 'RateLimited', retryAfterMs: 90 } } })
    .mockResolvedValue({ kind: 'failed', failure: { kind: 'transport', reason: 'network', message: '连接中断' } })
  const { result } = renderHook(() => useCrowds(owner))
  await waitFor(() => expect(result.current.snapshot.kind).toBe('ready'))
  await act(async () => { result.current.refresh() })
  expect(get).toHaveBeenCalledTimes(2)
  expect(result.current.snapshot).toMatchObject({ kind: 'ready', data: { invisible: true } })
  await act(async () => { result.current.refresh() })
  expect(result.current.snapshot.kind).toBe('failed')
})

it('隐身成功拒绝早期读取，阻止重复写入，切换场景立即撤下旧人群', async () => {
  live = pilot(scene)
  const visible = CrowdMapSchema.parse({ scene, invisible: false, crowds: [] })
  const slow = deferred<Outcome<CrowdMap>>()
  const fresh = deferred<Outcome<CrowdMap>>()
  const get = vi.spyOn(GetCrowdsAPI.prototype, 'send')
    .mockResolvedValueOnce({ kind: 'succeeded', result: visible })
    .mockReturnValueOnce(slow.promise)
    .mockReturnValueOnce(fresh.promise)
    .mockResolvedValue({ kind: 'succeeded', result: visible })
  const set = vi.spyOn(SetVisibilityAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: { invisible: true } })
  const { result, rerender } = renderHook(() => useCrowds(owner))
  await waitFor(() => expect(result.current.snapshot.kind).toBe('ready'))
  act(() => { result.current.refresh() })
  await act(async () => {
    result.current.setInvisible(true)
    result.current.setInvisible(true)
  })
  expect(set).toHaveBeenCalledOnce()
  await act(async () => { slow.resolve({ kind: 'succeeded', result: visible }); await slow.promise })
  expect(result.current.snapshot).toMatchObject({ kind: 'ready', data: { invisible: true } })
  expect(get).toHaveBeenCalledTimes(3)
  live = pilot()
  rerender()
  await act(async () => { fresh.resolve({ kind: 'succeeded', result: visible }); await fresh.promise })
  expect(result.current.snapshot.kind).toBe('idle')
  expect(result.current.command.kind).toBe('idle')
})

