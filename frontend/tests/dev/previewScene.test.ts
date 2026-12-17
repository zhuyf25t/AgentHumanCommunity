// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SkinIdSchema } from '@/apis/profile/objects/skins/SkinId'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { MapMetaSchema, type MapMeta } from '@/apis/world/objects/campus/MapMeta'
import { usePreviewScene } from '@/dev/DevWorldPage/usePreviewScene'
import { loadSceneArt } from '@/pages/WorldPage/components/WorldViewport/canvas/paintTerrain'
import type { SceneArt } from '@/pages/WorldPage/objects/map/SceneArt'
import { assetText, refreshAssets, setPreviewAssets } from '@/platform/art/resources'
import { loadSpriteAtlas, readSpriteAtlas, subscribeSpriteAtlas } from '@/platform/art/spriteAtlas'

vi.mock('@/platform/art/resources')
vi.mock('@/platform/art/spriteAtlas')
vi.mock('@/pages/WorldPage/components/WorldViewport/canvas/paintTerrain')

const release = ReleaseIdSchema.parse('rel-' + 'b'.repeat(64))
const shape = { width: 5, height: 5 }
function meta(scene: string, zoneId: string): MapMeta {
  return MapMetaSchema.parse({ scene, zoneId, ...shape, tileSizePx: 16, attribution: '测试地图' })
}
const room = meta('room', 'north')
const hall = meta('hall', 'north')
const yard = meta('yard', 'south')
const maps = [room, hall, yard]
const terrain = JSON.stringify({
  ...shape, orientation: 'orthogonal', infinite: false, tilewidth: 16, tileheight: 16,
  tilesets: [{ firstgid: 1, tiles: ['Walkable', 'Barrier', 'OpaqueBarrier'].map((value, id) =>
    ({ id, properties: [{ name: 'terrain', type: 'string', value }] })) }],
  layers: [{ ...shape, name: 'terrain', type: 'tilelayer', data: Array(25).fill(1) }]
})
function art(map: MapMeta): SceneArt {
  return { release, scene: map.scene, ground: new Image(), foreground: new Image(), inspect: new Map() }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ release, maps }))))
  vi.mocked(refreshAssets).mockResolvedValue({ release })
  vi.mocked(assetText).mockImplementation(async (_, path) => path.file === 'map.tmj' ? terrain : '[]')
  const skin = SkinIdSchema.parse('default')
  const atlas = {
    release, image: new Image(), defaultSkinId: skin,
    rows: new Map([[skin, { row: 0, name: '默认', series: '校园' }]])
  }
  vi.mocked(readSpriteAtlas).mockReturnValue(atlas)
  vi.mocked(loadSpriteAtlas).mockResolvedValue(atlas)
  vi.mocked(subscribeSpriteAtlas).mockReturnValue(vi.fn())
  vi.mocked(loadSceneArt).mockImplementation(async map => art(map))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it('切到下一场景时中止旧请求，迟到的图层不能覆盖新场景', async () => {
  let complete: ((scene: SceneArt) => void) | undefined
  const delayed = new Promise<SceneArt>(resolve => { complete = resolve })
  vi.mocked(loadSceneArt).mockReturnValueOnce(delayed)
  const { result, rerender, unmount } = renderHook(id => usePreviewScene(id), { initialProps: room.scene })
  await waitFor(() => expect(loadSceneArt).toHaveBeenCalledOnce())
  const signal = vi.mocked(loadSceneArt).mock.calls[0]?.[1]
  rerender(hall.scene)
  expect(signal?.aborted).toBe(true)
  await waitFor(() => expect(result.current.state.kind).toBe('ready'))
  const latest = result.current.state
  expect(latest).toMatchObject({ scene: {
    grid: { scene: hall.scene }, art: { scene: hall.scene }, sample: { self: { scene: hall.scene } }
  } })
  await act(async () => { complete?.(art(room)); await delayed })
  expect(result.current.state).toBe(latest)
  unmount()
  expect(setPreviewAssets).toHaveBeenLastCalledWith(false)
})

it('同版门表也不能跨区，修正后重试才能绘制', async () => {
  vi.mocked(assetText).mockResolvedValueOnce(terrain).mockResolvedValueOnce(
    JSON.stringify([{ entrance: { x: 0, y: 0 }, destination: yard.scene }]))
  const { result } = renderHook(() => usePreviewScene(room.scene))
  await waitFor(() => expect(result.current.state.kind).toBe('failed'))
  expect(loadSceneArt).not.toHaveBeenCalled()
  act(result.current.retry)
  await waitFor(() => expect(result.current.state.kind).toBe('ready'))
  expect(loadSceneArt).toHaveBeenCalledOnce()
})
