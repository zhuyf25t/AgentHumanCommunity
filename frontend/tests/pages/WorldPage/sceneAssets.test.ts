// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { SkinIdSchema } from '@/apis/profile/objects/skins/SkinId'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { TileSchema } from '@/apis/world/objects/Tile'
import { HpSchema } from '@/apis/world/objects/avatars/Hp'
import { MapMetaSchema } from '@/apis/world/objects/campus/MapMeta'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { mountWorldCanvas } from '@/pages/WorldPage/components/WorldViewport/canvas/mountWorldCanvas'
import { loadSceneArt } from '@/pages/WorldPage/components/WorldViewport/canvas/paintTerrain'
import type { WorldFrame } from '@/pages/WorldPage/components/WorldViewport/objects/WorldFrame'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import { assetImage, assetUrl, readAssets, refreshAssets, registerAssetScenes, subscribeAssets } from '@/platform/art/resources'
import { loadSpriteAtlas, readSpriteAtlas, skinName, spriteFrame, subscribeSpriteAtlas } from '@/platform/art/spriteAtlas'
import { WorldInfoSchema } from '@/apis/world/objects/apiTypes/campus/WorldInfo'
import { setWorldInfo } from '@/features/world/stores/worldStore'
import { useTerrainGrid } from '@/pages/WorldPage/hooks/useTerrainGrid'
import { fixtures } from '../../apis/samples'

vi.mock('@/platform/art/resources', async original => {
  const resources = await original<typeof import('@/platform/art/resources')>()
  return { ...resources, assetImage: vi.fn() }
})

const manifest = readFileSync('../assets/campuses/thu/characters/characters.json', 'utf8')
// PNG 的 IHDR 高度字段，与待校验的角色清单相互独立。
const atlasHeight = readFileSync('../assets/campuses/thu/characters/characters.png').readUInt32BE(20)
const release = (char: string) => ReleaseIdSchema.parse('rel-' + char.repeat(64))
const map = MapMetaSchema.parse({
  scene: 'auditorium-outdoor', zoneId: 'auditorium', width: 4, height: 1, tileSizePx: 16, attribution: '署名'
})
const grid: TerrainGrid = {
  ...map, release: release('d'), cells: ['Walkable', 'Walkable', 'Walkable', 'OpaqueBarrier'], portals: new Map()
}

function image(width: number, height: number) {
  const element = new Image()
  Object.defineProperties(element, {
    naturalWidth: { value: width },
    naturalHeight: { value: height }
  })
  return element
}

function imageGate() {
  let complete: (value: HTMLImageElement) => void = () => { throw new Error('图片请求未开始') }
  const result = new Promise<HTMLImageElement>(resolve => { complete = resolve })
  return { result, complete }
}

const unbind: Array<() => void> = []
afterEach(() => {
  while (unbind.length) unbind.pop()?.()
  vi.mocked(assetImage).mockReset()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('20 个订阅者只解码一次。旧图迟到或新图不完整时保留最近可用图集', async () => {
  let current = release('a')
  vi.stubGlobal('fetch', async (url: string) =>
    new Response(url === '/assets/current.json' ? JSON.stringify({ release: current }) : manifest))
  const gate = imageGate()
  vi.mocked(assetImage).mockImplementation(async id =>
    id === release('a') ? gate.result : image(id === release('c') ? 191 : 192, atlasHeight))
  const changed = vi.fn()
  for (let i = 0; i < 20; i++) unbind.push(subscribeSpriteAtlas(changed))
  await vi.waitFor(() => expect(readAssets()?.release).toBe(release('a')))
  const late = loadSpriteAtlas(release('a'))
  expect(assetImage).toHaveBeenCalledTimes(1)
  current = release('b')
  await refreshAssets()
  const next = await loadSpriteAtlas(current)
  expect(changed).toHaveBeenCalledTimes(20)
  expect(readSpriteAtlas()).toBe(next)
  expect(spriteFrame(next, SkinIdSchema.parse('agent.owl'), 'E', 1)).toEqual({
    x: 64, y: 128, width: 16, height: 16
  })
  const unknown = SkinIdSchema.parse('missing')
  expect(spriteFrame(next, unknown, 'S', 0).y).toBe(0)
  expect(skinName(next, unknown)).toBe('missing')
  gate.complete(image(192, atlasHeight))
  await late
  expect(readSpriteAtlas()).toBe(next)
  current = release('c')
  await refreshAssets()
  await expect(loadSpriteAtlas(current)).rejects.toThrow('尺寸')
  expect(readSpriteAtlas()).toBe(next)
  expect(assetImage).toHaveBeenCalledTimes(3)
})

it('同一发行号也通知区开关，整包路径拒绝清单以外场景', async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ release: grid.release })))
  const notify = vi.fn()
  unbind.push(subscribeAssets(notify))
  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce())
  const before = readAssets()
  await refreshAssets()
  expect(notify).toHaveBeenCalledTimes(2)
  expect(readAssets()).toBe(before)
  registerAssetScenes(WorldInfoSchema.parse({ ...fixtures.info, release: grid.release, maps: [map] }))
  expect(assetUrl(grid.release, { kind: 'scenes', scene: map.scene, file: 'map.tmj' }))
    .toBe('/assets/' + grid.release + '/scenes/auditorium-outdoor/map.tmj')
  expect(() => assetUrl(grid.release, {
    kind: 'scenes', scene: SceneIdSchema.parse('missing'), file: 'map.tmj'
  })).toThrow()
})

it('图层尺寸、查看点重复与门格冲突均阻止整批发布', async () => {
  registerAssetScenes(WorldInfoSchema.parse({ ...fixtures.info, release: grid.release, maps: [map] }))
  const point = { tile: TileSchema.parse({ x: 0, y: 0 }), text: '池边的石板' }
  let source = JSON.stringify([point])
  vi.stubGlobal('fetch', async () => new Response(source))
  const signal = new AbortController().signal
  vi.mocked(assetImage).mockResolvedValue(image(64, 16)).mockResolvedValueOnce(image(63, 16))
  await expect(loadSceneArt(grid, signal)).rejects.toThrow('尺寸')
  expect((await loadSceneArt(grid, signal)).inspect.get(0)).toBe(point.text)
  source = JSON.stringify([point, point])
  await expect(loadSceneArt(grid, signal)).rejects.toThrow('重复')
  source = JSON.stringify([point])
  const blocked = { ...grid, portals: new Map([[0, SceneIdSchema.parse('inside')]]) }
  await expect(loadSceneArt(blocked, signal)).rejects.toThrow('入口')
})

it('卸载时取消未完成的首帧，迟到图片不能重新挂载', async () => {
  const delayed = imageGate()
  const local = { ...grid, release: release('e') }
  vi.stubGlobal('fetch', async (url: string) => new Response(url === '/assets/current.json'
    ? JSON.stringify({ release: local.release }) : manifest))
  vi.mocked(assetImage).mockReturnValue(delayed.result)
  const host = document.createElement('div')
  const art = { scene: map.scene, release: local.release, ground: image(64, 16), foreground: image(64, 16), inspect: new Map<number, string>() }
  const controller = new AbortController()
  const mounting = mountWorldCanvas(host, local, art, controller.signal)
  controller.abort()
  delayed.complete(image(192, atlasHeight))
  await expect(mounting).rejects.toMatchObject({ name: 'AbortError' })
  expect(host.childElementCount).toBe(0)
})

it('同包切换场景丢弃旧请求，并拒绝跨区门的完整地图', async () => {
  const second = { ...map, scene: SceneIdSchema.parse('second') }
  const third = MapMetaSchema.parse({ ...map, scene: 'third', zoneId: 'other-zone' })
  const source = JSON.stringify({
    orientation: 'orthogonal', infinite: false, width: 4, height: 1, tilewidth: 16, tileheight: 16,
    layers: [{ type: 'tilelayer', name: 'terrain', width: 4, height: 1, data: [1, 1, 1, 3] }],
    tilesets: [{ firstgid: 1, tiles: ['Walkable', 'Barrier', 'OpaqueBarrier'].map((value, id) => ({
      id, properties: [{ name: 'terrain', type: 'string', value }]
    })) }]
  })
  let complete: (response: Response) => void = () => { throw new Error('地图请求未开始') }
  const delayed = new Promise<Response>(resolve => { complete = resolve })
  const paths: string[] = []
  vi.stubGlobal('fetch', async (path: string) => {
    paths.push(path)
    if (path === '/assets/current.json') return new Response(JSON.stringify({ release: release('f') }))
    if (path.endsWith('characters.json')) return new Response(manifest)
    if (path.endsWith(map.scene + '/map.tmj')) return delayed
    if (path.endsWith('map.tmj')) return new Response(source)
    if (path.endsWith('third/portals.json'))
      return new Response(JSON.stringify([{ entrance: { x: 3, y: 0 }, destination: second.scene }]))
    return new Response('[]')
  })
  vi.mocked(assetImage).mockImplementation(async (_, path) =>
    path.kind === 'characters' ? image(192, atlasHeight) : image(64, 16))
  const active = await refreshAssets()
  setWorldInfo(WorldInfoSchema.parse({ ...fixtures.info, release: active.release, maps: [map, second, third] }))
  const mounted = renderHook(selected => useTerrainGrid(selected, active), { initialProps: map })
  unbind.push(mounted.unmount)
  expect(paths.some(p => p.endsWith(map.scene + '/map.tmj'))).toBe(true)
  mounted.rerender(second)
  await waitFor(() => expect(mounted.result.current).toMatchObject({
    kind: 'ready', grid: { scene: second.scene }, art: { scene: second.scene }
  }))
  await act(async () => { complete(new Response(source)) })
  expect(mounted.result.current).toMatchObject({ kind: 'ready', grid: { scene: second.scene } })
  expect(paths.some(p => p.endsWith(map.scene + '/inspect.json'))).toBe(false)
  mounted.rerender(third)
  expect(mounted.result.current.kind).toBe('loading')
  await waitFor(() => expect(mounted.result.current.kind).toBe('failed'))
  expect(paths.some(p => p.endsWith('third/inspect.json'))).toBe(false)
})

it('实际绘制后反算指针，合并重绘并在销毁时清理定时器与反馈', async () => {
  vi.stubGlobal('fetch', async (url: string) => new Response(url === '/assets/current.json'
    ? JSON.stringify({ release: grid.release }) : manifest))
  vi.mocked(assetImage).mockResolvedValue(image(192, atlasHeight))
  await refreshAssets()
  const requests = new Map<number, FrameRequestCallback>()
  let sequence = 0
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { requests.set(++sequence, fn); return sequence })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => requests.delete(id))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const text = vi.fn()
  const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')
  if (!descriptor) throw new Error('测试环境不支持 Canvas')
  unbind.push(() => { Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', descriptor) })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true, value(this: HTMLCanvasElement) {
      return {
        canvas: this, save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(),
        drawImage: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), arc: vi.fn(),
        moveTo: vi.fn(), lineTo: vi.fn(), fillText: text, strokeText: vi.fn(), measureText: () => ({ width: 20 })
      }
    }
  })
  history.replaceState(null, '', '?hour=12')
  const host = document.createElement('div')
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(45, 27, 800, 480))
  const art = { scene: map.scene, release: grid.release, ground: image(64, 16), foreground: image(64, 16), inspect: new Map<number, string>() }
  const onError = vi.fn()
  const canvas = await mountWorldCanvas(host, grid, art, new AbortController().signal, onError)
  unbind.push(canvas.destroy)
  const frame: WorldFrame = {
    center: { x: 1.5, y: 0.5 }, visible: new Set([0, 1, 2]), stepMs: 250, others: [], circles: [],
    self: {
      accountId: AccountIdSchema.parse('00000000-0000-4000-8000-000000000001'),
      tile: TileSchema.parse({ x: 1, y: 0 }), facing: 'S', name: '我', controller: { kind: 'Human' },
      skinId: null, hpRatio: null, faded: false
    }
  }
  const draw = (now: number) => {
    const queued = [...requests.values()]
    requests.clear()
    queued.forEach(fn => fn(now))
    expect(onError).not.toHaveBeenCalled()
  }
  expect(canvas.tileAt(445, 267)).toBeNull()
  canvas.update(frame)
  canvas.update(frame)
  expect(requests.size).toBe(1)
  draw(performance.now())
  expect(canvas.tileAt(445, 267)).toEqual(frame.self.tile)
  expect(requests.size).toBe(0)
  canvas.hit(frame.self.accountId, HpSchema.parse(25))
  canvas.say(frame.self.accountId, '你好', false)
  canvas.say(frame.self.accountId, ' ', true)
  canvas.markTarget(TileSchema.parse({ x: 2, y: 0 }))
  const start = performance.now()
  draw(start + 15)
  expect(host.querySelector('canvas')?.dataset.targetX).toBe('2')
  expect(text.mock.calls.map(call => call[0])).toContain('−25')
  expect(text.mock.calls.map(call => call[0])).toContain('你好')
  text.mockClear()
  draw(start + 950)
  expect(text.mock.calls.map(call => call[0])).not.toContain('−25')
  expect(host.querySelector('canvas')?.dataset.targetX).toBeUndefined()
  expect(requests.size).toBe(0)
  canvas.destroy()
  canvas.destroy()
  canvas.say(frame.self.accountId, '再见', false)
  canvas.update(frame)
  expect(canvas.tileAt(445, 267)).toBeNull()
  expect(requests.size).toBe(0)
  expect(host.childElementCount).toBe(0)
})
