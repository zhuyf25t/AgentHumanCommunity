// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { z } from 'zod/v3'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { TileSchema } from '@/apis/world/objects/Tile'
import { AvatarViewSchema } from '@/apis/world/objects/avatars/AvatarView'
import { HpSchema } from '@/apis/world/objects/avatars/Hp'
import { MapMetaSchema } from '@/apis/world/objects/campus/MapMeta'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { avatarLook } from '@/pages/WorldPage/components/WorldViewport/functions/avatarLook'
import { bubbleLeft, bubbleLines, bubbleMs, nameCenter, tailBase } from '@/pages/WorldPage/components/WorldViewport/functions/bubbleLayout'
import { advance, followTarget, walkFrame } from '@/pages/WorldPage/components/WorldViewport/functions/chase'
import { clockHour, skyAt } from '@/pages/WorldPage/components/WorldViewport/functions/daylight'
import { lookAround } from '@/pages/WorldPage/components/WorldViewport/functions/lookAround'
import { pickTile } from '@/pages/WorldPage/components/WorldViewport/functions/pickTile'
import { orderOnTile, visibleAvatars } from '@/pages/WorldPage/components/WorldViewport/functions/visibleScene'
import { cameraView, screenTile, tileCenter } from '@/pages/WorldPage/functions/map/camera'
import { circleStyle } from '@/pages/WorldPage/functions/map/circleStyle'
import { fractionToTile, minimapHeightPx, nextZoom, parseTileInput, tileToFraction } from '@/pages/WorldPage/functions/map/mapProjection'
import { canStand, portalAt, terrainAt, tileIndex } from '@/pages/WorldPage/functions/map/terrain'
import { mismatchWith, parseTerrainGrid } from '@/pages/WorldPage/functions/map/tiledMap'
import { visibleTiles } from '@/pages/WorldPage/functions/map/vision'
import type { SceneArt } from '@/pages/WorldPage/objects/map/SceneArt'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import { parseStrictJson } from '@/platform/http/parseStrictJson'

const release = ReleaseIdSchema.parse('rel-' + 'a'.repeat(64))
const map = MapMetaSchema.parse({
  scene: 'auditorium-outdoor', zoneId: 'auditorium', width: 100, height: 75, tileSizePx: 16, attribution: '公开署名'
})
const tile = (x: number, y: number) => TileSchema.parse({ x, y })
const inside = SceneIdSchema.parse('inside')
const entrance = tile(2, 0)
const door = { entrance, destination: inside }
const grid: TerrainGrid = {
  ...map, release, width: 4, height: 1,
  cells: ['Walkable', 'Walkable', 'OpaqueBarrier', 'Walkable'], portals: new Map([[2, inside]])
}
const art: SceneArt = {
  scene: map.scene, release, ground: new Image(), foreground: new Image(),
  inspect: new Map([[1, '树枝间的麻雀'], [3, '雾后的树']])
}

const vectors = z.array(z.object({
  name: z.string(), grid: z.array(z.array(z.enum(['Walkable', 'Barrier', 'OpaqueBarrier']))),
  from: TileSchema, radius: z.number(), visible: z.array(z.string())
})).parse(parseStrictJson(readFileSync('../contract/test-vectors/vision.json', 'utf8')))
it.each(vectors)('与后端共享视线向量 $name', sample => {
  const width = sample.grid[0]?.length ?? 0
  const scene = { ...grid, width, height: sample.grid.length, cells: sample.grid.flat(), portals: new Map() }
  const visible = visibleTiles(scene, sample.from, sample.radius)
  const result = [...visible].map(i => i % width + ',' + Math.floor(i / width))
  expect(new Set(result)).toEqual(new Set(sample.visible))
})

it('身边两格内的东西按远近排，同样近时先看面朝的，看不见的不算', () => {
  const field: TerrainGrid = { ...grid, width: 6, height: 5, cells: Array.from({ length: 30 }, () => 'Walkable' as const), portals: new Map() }
  const at = (x: number, y: number) => tileIndex(field, tile(x, y))
  const texts = new Map([[at(1, 2), '左'], [at(3, 2), '右'], [at(2, 0), '上'], [at(5, 2), '太远']])
  const all = new Set(Array.from({ length: 30 }, (_, i) => i))
  expect(lookAround(field, texts, all, tile(2, 2), 'E')).toEqual([tile(3, 2), tile(1, 2), tile(2, 0)])
  expect(lookAround(field, texts, all, tile(2, 2), 'W')[0]).toEqual(tile(1, 2))
  expect(lookAround(field, texts, new Set([at(2, 0)]), tile(2, 2), 'E')).toEqual([tile(2, 0)])
  // 右边缘不会折到下一行的左侧。
  expect(lookAround(field, new Map([[at(0, 3), '下一行']]), all, tile(5, 2), 'E')).toEqual([])
})

it('地图边界不折回下一行，入口不允许站立', () => {
  for (const out of [tile(4, 0), tile(-1, 1), tile(0, -1)]) {
    expect(tileIndex(grid, out)).toBe(-1)
    expect(terrainAt(grid, out)).toBeNull()
    expect(visibleTiles(grid, out, 4).size).toBe(0)
  }
  expect(visibleTiles(grid, tile(0, 0), -1).size).toBe(0)
  expect(visibleTiles(grid, tile(0, 0), 1.4).size).toBe(0)
  expect(canStand(grid, entrance)).toBe(false)
  expect(portalAt(grid, entrance)).toBe(inside)
})

it('解析交付的地图，校验署名和逻辑格 3750', () => {
  const source = readFileSync('../assets/campuses/thu/scenes/auditorium-outdoor/map.tmj', 'utf8')
  const parsed = parseTerrainGrid(source, release, map, [])
  expect(parsed.kind).toBe('ok')
  if (parsed.kind !== 'ok') throw new Error(parsed.reason)
  expect(parsed.grid.cells[3750]).toBe('OpaqueBarrier')
  expect(parsed.grid.attribution).toBe(map.attribution)
  expect(mismatchWith(parsed.grid, release, map)).toBeNull()
  expect(mismatchWith(parsed.grid, release, { ...map, scene: inside })).toBeTruthy()
  expect(mismatchWith(parsed.grid, release, { ...map, tileSizePx: 32 })).toBeTruthy()
  expect(mismatchWith(parsed.grid, ReleaseIdSchema.parse('rel-' + 'b'.repeat(64)), map)).toBeTruthy()
})

it('严格识别图块、地形层和门表，拒绝反转标记、外链图块与重复入口', () => {
  const tiles = ['Walkable', 'Barrier', 'OpaqueBarrier'].map((value, id) => ({
    id, properties: [{ name: 'terrain', type: 'string', value }]
  }))
  const layer = { name: 'terrain', type: 'tilelayer', width: 4, height: 1, data: [1, 1, 3, 2] }
  const source = {
    orientation: 'orthogonal', infinite: false, width: 4, height: 1,
    tilewidth: 16, tileheight: 16, layers: [layer, { name: 'decor' }], tilesets: [{ firstgid: 1, tiles }]
  }
  const parse = (patch: object, portals = [door]) =>
    parseTerrainGrid(JSON.stringify({ ...source, ...patch }), release, grid, portals).kind
  expect(parse({})).toBe('ok')
  for (const data of [[1, 1, 3], [1, 1, 0, 2], [1, 1, 2147483651, 2], [1, 2, 3, 2]]) {
    expect(parse({ layers: [{ ...layer, data }] })).toBe('invalid')
  }
  expect(parse({ layers: [layer, layer] })).toBe('invalid')
  expect(parse({ tilesets: [{ firstgid: 1, source: 'external.tsx', tiles }] })).toBe('invalid')
  const duplicate = tiles.map(t => ({ ...t, properties: [...t.properties, ...t.properties] }))
  expect(parse({ tilesets: [{ firstgid: 1, tiles: duplicate }] })).toBe('invalid')
  expect(parse({}, [door, door])).toBe('invalid')
  expect(parse({}, [{ ...door, entrance: tile(3, 0) }])).toBe('invalid')
})

export async function checkCanvasCoordinates(): Promise<void> {
  expect(cameraView(tileCenter(entrance), 0, 200, 1, 16)).toBeNull()
  for (const [width, height] of [[1000, 700], [360, 840], [699, 770]]) {
    if (!width || !height) throw new Error('缺少视口尺寸')
    for (const size of [12, 16, 32]) for (const dpr of [1, 1.25, 2]) {
      const view = cameraView({ x: 54.25, y: 30.875 }, width, height, dpr, size)
      if (!view) throw new Error('相机未就绪')
      expect(view.width).toBe(Math.round(width * dpr))
      for (const point of [tile(0, 0), tile(54, 30), tile(99, 74)]) {
        const center = tileCenter(point)
        const x = (center.x * size - view.originX) * view.scale / view.dpr
        const y = (center.y * size - view.originY) * view.scale / view.dpr
        expect(screenTile(view, x, y)).toEqual(point)
      }
    }
  }
}
it('镜头偏移、横竖屏和高像素比下点击格心保持不变', checkCanvasCoordinates)

it('缩略地图边缘可选，坐标输入不能静默夹到界内', () => {
  expect(minimapHeightPx(map)).toBe(138)
  expect(minimapHeightPx(null)).toBe(138)
  const { fx, fy } = tileToFraction(tile(12, 34), map)
  expect(fractionToTile(fx, fy, map)).toEqual(tile(12, 34))
  expect(fractionToTile(1, 1, map)).toEqual(tile(99, 74))
  expect(parseTileInput(' 99 ', '74', map)).toEqual(tile(99, 74))
  for (const value of ['', '-1', '1.5', '1e1', '+2', '100']) expect(parseTileInput(value, '0', map)).toBeNull()
  expect(nextZoom(1, 1)).toBe(1)
  expect(nextZoom(6, -1)).toBe(6)
  expect(nextZoom(2, -100)).toBe(2.5)
})

it('人物先于查看点，雾后与异场景不泄漏人物或说明', () => {
  const avatar = AvatarViewSchema.parse({
    accountId: '00000000-0000-4000-8000-000000000001', scene: map.scene, tile: tile(1, 0),
    facing: 'E', controller: { kind: 'Human' }
  })
  const agent = AvatarViewSchema.parse({
    ...avatar, accountId: '00000000-0000-4000-8000-000000000002', controller: { kind: 'Agent', hp: 70 }
  })
  const hidden = { ...avatar, accountId: AccountIdSchema.parse('00000000-0000-4000-8000-000000000003'), tile: tile(3, 0) }
  const remote = { ...avatar, accountId: AccountIdSchema.parse('00000000-0000-4000-8000-000000000004'), scene: inside }
  const visible = visibleTiles(grid, tile(0, 0), 3)
  const roster = new Map([avatar, agent, hidden, remote].map(a => [a.accountId, a]))
  const ordered = orderOnTile(visibleAvatars(grid, visible, roster), new Set([agent.accountId]), new Map())
  expect(ordered).toEqual([agent, avatar])
  expect(avatarLook(agent, null, false, true, HpSchema.parse(100))).toMatchObject({
    name: '某位同学', hpRatio: 0.7, faded: true, skinId: null
  })
  expect(avatarLook(avatar, null, true, false, HpSchema.parse(100)).hpRatio).toBeNull()
  expect(pickTile(avatar.tile, grid, art, visible, ordered, true)).toEqual({
    kind: 'people', ids: [agent.accountId, avatar.accountId]
  })
  expect(pickTile(avatar.tile, grid, art, visible, [], true).kind).toBe('inspect')
  expect(pickTile(entrance, grid, art, visible, ordered, true).kind).toBe('portal')
  expect(pickTile(hidden.tile, grid, art, visible, [hidden], true).kind).toBe('ignore')
  expect(pickTile(avatar.tile, grid, { ...art, scene: inside }, visible, ordered, true).kind).toBe('ignore')
  expect(pickTile(tile(0, 0), grid, art, visible, [], false).kind).toBe('ignore')
  expect(pickTile(tile(0, 0), grid, art, visible, [], true).kind).toBe('walk')
})

it('追赶平滑、累计时间、步态与跨格直接到位', () => {
  const origin = followTarget(null, tile(0, 0), 0, 250)
  const moving = followTarget(origin, tile(1, 0), 0, 250)
  expect(followTarget(moving, tile(1, 0), 15, 250)).toBe(moving)
  const next = advance(moving, 250, 250)
  expect(next.pos.x).toBeGreaterThan(1.25)
  expect(next.pos.x).toBeLessThan(1.5)
  expect(advance(next, 320, 250).movingSince).toBeNull()
  expect(followTarget(moving, tile(10, 0), 1, 250).pos).toEqual(tileCenter(tile(10, 0)))
  expect([walkFrame(null, 0, 250), walkFrame(0, 10, 250), walkFrame(0, 150, 250)]).toEqual([0, 1, 2])
})

it('气泡按码点折行、避让人物，时段与圈的颜色独立于控制状态', () => {
  expect(bubbleLines('  你\n 好 ')).toEqual(['你 好'])
  expect(bubbleLines('🐦'.repeat(29))).toEqual(['🐦'.repeat(14), '🐦'.repeat(13) + '…'])
  expect(bubbleMs('🐦')).toBe(4120)
  expect(bubbleMs('长'.repeat(100))).toBe(9000)
  const people = [new DOMRectReadOnly(180, 10, 40, 50)]
  expect(bubbleLeft(200, 20, 40, 120, 30, [], [], 400)).toBe(140)
  expect(bubbleLeft(200, 20, 40, 120, 30, people, [], 400)).toBe(230)
  expect(bubbleLeft(200, 20, 40, 120, 30, people, [], 300)).toBe(50)
  expect(tailBase(400, 50, 120, 8)).toBe(162)
  expect(skyAt(clockHour(new Date(), '?hour=21.5', true)).label).toBe('夜晚')
  expect(skyAt(clockHour(new Date(), '', true))).toMatchObject({ label: '中午', lamp: 0, a: 0 })
  expect(skyAt(0)).toEqual(skyAt(24))
  expect(skyAt(-1)).toEqual(skyAt(23))
  expect(circleStyle({ kind: 'Settled', openness: 'Open' })).toMatchObject({ fillAlpha: 0.18, dashed: false })
  expect(circleStyle({ kind: 'Dissolved' })).toBeNull()
})

it('390 像素窄屏相邻两格的长昵称避开本人标签，空间不足时另起一行', () => {
  const me = new DOMRectReadOnly(180, 388, 30, 20)
  const right = nameCenter(255, 398, 114, 20, 390, [me], false)
  expect(right.x - 57).toBeGreaterThanOrEqual(me.right + 4)
  expect(right.y).toBe(398)
  const center = nameCenter(201, 398, 114, 20, 390, [me], false)
  expect(center.y + 10).toBeLessThan(me.top)
})
