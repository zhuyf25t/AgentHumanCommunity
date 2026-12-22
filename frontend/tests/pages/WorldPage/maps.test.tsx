// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CrowdMapSchema } from '@/apis/community/objects/apiTypes/CrowdMap'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { GameRulesSchema } from '@/apis/world/objects/GameRules'
import { TileSchema, type Tile } from '@/apis/world/objects/Tile'
import { MpSchema } from '@/apis/world/objects/avatars/Mp'
import { MapMetaSchema } from '@/apis/world/objects/campus/MapMeta'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { BigMapOverlay } from '@/pages/WorldPage/components/BigMapOverlay'
import { anchorScroll, geometry } from '@/pages/WorldPage/components/BigMapOverlay/mapGeometry'
import { MinimapCorner } from '@/pages/WorldPage/components/MinimapCorner'
import { paintMinimap } from '@/pages/WorldPage/components/MinimapCorner/paintMinimap'
import { crowdNote, crowdDotPx, landingNear, nearestCrowd, othersIn } from '@/pages/WorldPage/functions/map/crowds'
import { tileToFraction } from '@/pages/WorldPage/functions/map/mapProjection'
import { useBigMap } from '@/pages/WorldPage/hooks/useBigMap'
import type { useCrowds } from '@/pages/WorldPage/hooks/useCrowds'
import type { SceneArt } from '@/pages/WorldPage/objects/map/SceneArt'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import type { WorldControl } from '@/pages/WorldPage/objects/WorldControl'
import { fixtures } from '../../apis/samples'

const map = MapMetaSchema.parse({
  scene: 'outdoor', zoneId: 'campus', width: 100, height: 75, tileSizePx: 16, attribution: '署名原文'
})
const release = ReleaseIdSchema.parse('rel-' + '1'.repeat(64))
const grid: TerrainGrid = {
  ...map, release, cells: Array.from({ length: 7500 }, () => 'Walkable'),
  portals: new Map([[404, SceneIdSchema.parse('inside')]])
}
const art: SceneArt = { scene: map.scene, release, ground: new Image(), foreground: new Image(), inspect: new Map() }
const tile = (x: number, y: number) => TileSchema.parse({ x, y })
const accountId = AccountIdSchema.parse(fixtures.a)
const you = tile(0, 0)
const control: WorldControl = {
  role: 'Pilot', delegation: 'Human', canTravel: true, canMove: true, away: false,
  avatar: { accountId, scene: map.scene, tile: you, facing: 'N', controller: { kind: 'Human' } }
}
const groups = [{ center: tile(3, 4), count: 1 }, { center: tile(0, 9), count: 2 }, { center: tile(10, 10), count: 5 }]
const data = CrowdMapSchema.parse({ scene: map.scene, invisible: false, crowds: groups })
const draw = vi.fn()
const crowds: ReturnType<typeof useCrowds> = {
  snapshot: { kind: 'ready', data }, command: { kind: 'idle' }, setInvisible: vi.fn(), refresh: vi.fn()
}
let phone = false
vi.mock('@/platform/browser/useMediaQuery', () => ({ isPhone: () => phone, useMediaQuery: () => phone }))
vi.mock('@/features/social/socialStore', () => ({ useSocial: () => ({ relations: null }) }))

beforeEach(() => {
  phone = false
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true }
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.open = false }
  })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true, value: () => ({ drawImage: draw })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('聚合箭头忽略近处，按整格距离稳定排序，按方环选择建议落点', () => {
  expect([1, 2, 4, 5].map(crowdDotPx)).toEqual([6, 8, 8, 11])
  expect(nearestCrowd(groups, you)).toEqual({ crowd: groups[1], distance: 9, angle: 90 })
  expect(nearestCrowd(groups, null)).toBeNull()
  expect(nearestCrowd([{ center: tile(7, 0), count: 5 }], you)).toBeNull()
  expect(nearestCrowd([{ center: tile(8, 0), count: 2 }, { center: tile(8, 1), count: 3 }], you)?.angle).toBe(0)
  const center = tile(10, 10)
  expect(landingNear(center, () => true)).toEqual(tile(8, 8))
  expect(landingNear(center, t => t.x === 13)).toEqual(tile(13, 7))
  expect(landingNear(center, t => t === center)).toBe(center)
  expect(landingNear(center, () => false)).toBeNull()
})

it('留白和滚动像素取整不改变指针下格号', () => {
  expect(geometry(map, 1000, 600, 1)).toEqual({ width: 800, height: 600, left: 100, top: 0 })
  const zoomed = geometry(map, 1000, 600, 2)
  expect(anchorScroll(0.5, 500, zoomed.width, zoomed.left, 100)).toBe(300)
  expect(anchorScroll(0.5, 300, zoomed.height, zoomed.top, 75)).toBe(300)
  for (const x of [0, 23, 99]) {
    const { fx } = tileToFraction(tile(x, 7), map)
    const scroll = anchorScroll(fx, 91, 419, 15, 100)
    expect(Math.floor((scroll + 91 - 15) / 419 * 100)).toBe(x)
  }
  expect(anchorScroll(0.0799, 0.49, 100, 0, 100)).toBe(7)
})

it('人群统计里只剩自己时不说附近有人', () => {
  const alone = [{ center: tile(3, 3), count: 1 }]
  const note = (crowds: typeof alone, invisible: boolean) => crowdNote(othersIn(crowds, tile(3, 3), invisible), tile(3, 3))
  expect(note(alone, false)).toBe('这里暂时只有你')
  expect(note([], true)).toBe('这里暂时只有你')
  expect(note(alone, true)).toBe('人群就在附近')
  expect(note([{ center: tile(3, 3), count: 2 }], false)).toBe('人群就在附近')
})

it('地图上的人数不算本人，只动本人所在的方格', () => {
  const me = tile(7, 1), far = { center: tile(12, 4), count: 1 }
  expect(othersIn([{ center: tile(4, 4), count: 1 }, far], me, false)).toEqual([far])
  expect(othersIn([{ center: tile(5, 2), count: 3 }, far], me, false)).toEqual([{ center: tile(5, 2), count: 2 }, far])
  expect(othersIn([{ center: tile(4, 4), count: 1 }, far], me, true)).toHaveLength(2)
  // 位置还没确认时不乱减；全场只有一个人时，那必定是本人。
  expect(othersIn([{ center: tile(4, 4), count: 1 }, far], null, false)).toHaveLength(2)
  expect(othersIn([far], null, false)).toEqual([])
})

it('两层按同一矩形绘制，换场和换版都不借用旧地标', () => {
  const canvas = document.createElement('canvas')
  paintMinimap(canvas, grid, art)
  expect(draw.mock.calls).toEqual([[art.ground, 0, 0, 1600, 1200], [art.foreground, 0, 0, 1600, 1200]])
  paintMinimap(canvas, grid, { ...art, scene: SceneIdSchema.parse('inside') })
  expect(canvas.width).toBe(0)
  paintMinimap(canvas, grid, { ...art, release: ReleaseIdSchema.parse('rel-' + '9'.repeat(64)) })
  expect(draw).toHaveBeenCalledTimes(2)
})

it('小图只在图层变化时重画，隐身按钮不打开地图，换场撤下旧人群', () => {
  const openMap = vi.fn()
  const props = { map, grid, art, crowds, openMap, you }
  const screen = render(<MinimapCorner {...props} />)
  expect(screen.getByTestId('crowd-arrow').textContent).toContain('9 格')
  fireEvent.click(screen.getByTestId('map-invisible'))
  expect(crowds.setInvisible).toHaveBeenCalledWith(true)
  expect(openMap).not.toHaveBeenCalled()
  screen.rerender(<MinimapCorner {...props} you={tile(1, 0)} />)
  expect(draw).toHaveBeenCalledTimes(2)
  screen.rerender(<MinimapCorner {...props} map={{ ...map, scene: SceneIdSchema.parse('inside') }} you={null} />)
  expect(screen.queryByTestId('minimap-crowd')).toBeNull()
  expect(screen.queryByTestId('minimap-canvas')).toBeNull()
  expect(screen.queryByTestId('minimap-you')).toBeNull()
  fireEvent.click(screen.getByTestId('minimap-open'))
  expect(openMap).toHaveBeenCalledOnce()
})

it('M、Esc、输入法、失效回调和重新开启的缩放范围', () => {
  phone = true
  const hook = renderHook((enabled: boolean) => useBigMap(enabled, map), { initialProps: true })
  fireEvent.keyDown(window, { code: 'KeyM', repeat: true })
  fireEvent.keyDown(window, { code: 'KeyM', isComposing: true })
  expect(hook.result.current.state.kind).toBe('closed')
  fireEvent.keyDown(window, { code: 'KeyM' })
  expect(hook.result.current.state).toEqual({ kind: 'open', selected: null, zoom: 3 })
  const input = document.createElement('input')
  document.body.append(input)
  fireEvent.keyDown(input, { code: 'KeyM' })
  const selected = tile(9, 8)
  act(() => {
    hook.result.current.select(selected)
    hook.result.current.zoomTo(0)
    hook.result.current.select(tile(100, 75))
  })
  const open = hook.result.current.state
  expect(open).toEqual({ kind: 'open', selected, zoom: 1 })
  if (open.kind === 'open') expect(open.selected).not.toBe(selected)
  fireEvent.keyDown(input, { key: 'Escape' })
  input.remove()
  act(() => hook.result.current.zoomTo(2))
  expect(hook.result.current.state.kind).toBe('closed')
  const previous = hook.result.current
  hook.rerender(false)
  hook.rerender(true)
  act(() => { hook.result.current.toggle(); previous.select(tile(1, 1)); hook.result.current.zoomTo(10) })
  expect(hook.result.current.state).toEqual({ kind: 'open', selected: null, zoom: 6 })
})

it('人群按钮只选点，定位门不能穿越，坐标校验通过后再确认发送', () => {
  const confirm = vi.fn()
  const close = vi.fn()
  const select = vi.fn<(value: Tile) => void>()
  const zoomTo = vi.fn()
  const props = { map, grid, art, rules: GameRulesSchema.parse(fixtures.rules), control,
    you, mp: MpSchema.parse(60), crowds, zoom: 1, select, zoomTo,
    teleport: { state: { kind: 'idle' } satisfies { kind: 'idle' }, confirm }, close }
  const screen = render(<BigMapOverlay {...props} selected={null} />)
  fireEvent.click(screen.getByTestId('big-map-busiest'))
  expect(select).toHaveBeenCalledWith(tile(8, 8))
  expect(zoomTo).toHaveBeenCalledWith(3)
  expect(confirm).not.toHaveBeenCalled()
  screen.rerender(<BigMapOverlay {...props} selected={tile(4, 4)} />)
  expect(screen.getByText('回到场景里直接点这扇门就能过去')).toBeTruthy()
  fireEvent.click(screen.getByTestId('teleport-confirm'))
  expect(confirm).not.toHaveBeenCalled()
  expect(screen.queryByTestId('teleport-here')).toBeNull()
  fireEvent.change(screen.getByTestId('coord-x'), { target: { value: '1e1' } })
  expect(screen.getByText('定位').hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByTestId('coord-x'), { target: { value: '30' } })
  fireEvent.change(screen.getByTestId('coord-y'), { target: { value: '40' } })
  fireEvent.click(screen.getByText('定位'))
  expect(select).toHaveBeenCalledWith(tile(30, 40))
  screen.rerender(<BigMapOverlay {...props} selected={tile(30, 40)} />)
  expect(screen.getByTestId('teleport-cost').textContent).toContain('25 MP')
  fireEvent.click(screen.getByTestId('teleport-confirm'))
  expect(confirm).toHaveBeenCalledOnce()
  select.mockClear()
  fireEvent.click(screen.getByTestId('teleport-here'))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(select).not.toHaveBeenCalled()
  screen.rerender(<BigMapOverlay {...props} teleport={null} crowds={null} selected={tile(3, 4)} />)
  expect(screen.queryByTestId('teleport-confirm')).toBeNull()
})

it('主指针拖动与取消不会选点，留白不命中，触控板横向滚动只平移', () => {
  const select = vi.fn()
  const zoomTo = vi.fn()
  const screen = render(<BigMapOverlay map={map} grid={grid} art={art} rules={GameRulesSchema.parse(fixtures.rules)}
    control={control} you={you} mp={MpSchema.parse(60)} crowds={null} zoom={2} selected={null}
    select={select} zoomTo={zoomTo} teleport={null} close={vi.fn()} />)
  const viewport = screen.getByTestId('big-map-viewport')
  const surface = screen.getByTestId('big-map-surface')
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 800, 600))
  const releasePointerCapture = vi.fn()
  Object.defineProperties(viewport, {
    setPointerCapture: { value: vi.fn() },
    hasPointerCapture: { value: () => true },
    releasePointerCapture: { value: releasePointerCapture }
  })
  function pointer(type: string, clientX: number, primary = true) {
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 300, button: 0 })
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: primary } })
    fireEvent(surface, event)
  }
  pointer('pointerdown', 500, false)
  pointer('pointerup', 500, false)
  pointer('pointerdown', 500)
  pointer('pointercancel', 500)
  pointer('pointerdown', 50)
  pointer('pointerup', 50)
  pointer('pointerdown', 500)
  pointer('pointermove', 492)
  pointer('pointerup', 492)
  expect(viewport.scrollLeft).toBe(8)
  expect(select).not.toHaveBeenCalled()
  fireEvent.wheel(viewport, { deltaX: 60, deltaY: 1 })
  expect(viewport.scrollLeft).toBe(68)
  expect(zoomTo).not.toHaveBeenCalled()
  pointer('pointerdown', 500)
  pointer('pointerup', 500)
  expect(select).toHaveBeenCalledExactlyOnceWith(tile(50, 37))
  expect(releasePointerCapture).toHaveBeenCalledTimes(4)
})

it('双指张开放大，并指后松手不会误选落点', () => {
  const select = vi.fn()
  const zoomTo = vi.fn()
  const sizes = { clientWidth: 800, clientHeight: 600 }
  for (const [key, value] of Object.entries(sizes)) vi.spyOn(HTMLElement.prototype, key as 'clientWidth', 'get').mockReturnValue(value)
  const screen = render(<BigMapOverlay map={map} grid={grid} art={art} rules={GameRulesSchema.parse(fixtures.rules)}
    control={control} you={you} mp={MpSchema.parse(60)} crowds={null} zoom={2} selected={null}
    select={select} zoomTo={zoomTo} teleport={null} close={vi.fn()} />)
  const viewport = screen.getByTestId('big-map-viewport')
  const surface = screen.getByTestId('big-map-surface')
  Object.defineProperties(viewport, {
    setPointerCapture: { value: vi.fn() }, hasPointerCapture: { value: () => false }, releasePointerCapture: { value: vi.fn() }
  })
  function touch(type: string, pointerId: number, clientX: number) {
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 300, button: 0 })
    Object.defineProperties(event, { pointerId: { value: pointerId }, isPrimary: { value: pointerId === 1 }, pointerType: { value: 'touch' } })
    fireEvent(surface, event)
  }
  touch('pointerdown', 1, 350)
  touch('pointerdown', 2, 450)
  touch('pointermove', 2, 500)
  expect(zoomTo).toHaveBeenLastCalledWith(3)
  touch('pointermove', 2, 1000)
  expect(zoomTo).toHaveBeenLastCalledWith(6)
  touch('pointerup', 2, 1000)
  touch('pointerup', 1, 350)
  expect(select).not.toHaveBeenCalled()
})
