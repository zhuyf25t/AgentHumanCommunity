import { z } from 'zod/v3'
import type { ReleaseId } from '../../../../apis/system/objects/ReleaseId'
import type { PortalBrief } from '../../../../apis/world/objects/apiTypes/campus/PortalBrief'
import type { MapMeta } from '../../../../apis/world/objects/campus/MapMeta'
import type { SceneId } from '../../../../apis/world/objects/campus/SceneId'
import { parseStrictJson } from '../../../../platform/http/parseStrictJson'
import type { Terrain } from '../../objects/map/Terrain'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { tileIndex } from './terrain'

const dimension = z.number().int().positive().safe()
const property = z.object({ name: z.string(), type: z.string(), value: z.unknown() })
const tileset = z.object({
  firstgid: z.literal(1),
  source: z.never().optional(),
  tilecount: z.literal(3).optional(),
  tilewidth: dimension.optional(),
  tileheight: dimension.optional(),
  tiles: z.array(z.object({
    id: z.number().int().min(0).max(2),
    properties: z.array(property)
  })).length(3)
})
const tiled = z.object({
  orientation: z.literal('orthogonal'), infinite: z.literal(false),
  width: dimension, height: dimension, tilewidth: dimension, tileheight: dimension,
  layers: z.array(z.object({ name: z.string() }).passthrough()),
  tilesets: z.tuple([tileset])
})
const terrainLayer = z.object({
  type: z.literal('tilelayer'), width: dimension, height: dimension,
  x: z.literal(0).optional(), y: z.literal(0).optional(),
  offsetx: z.literal(0).optional(), offsety: z.literal(0).optional(),
  data: z.array(z.number().int().min(1).max(3))
})
const terrainOrder: readonly Terrain[] = ['Walkable', 'Barrier', 'OpaqueBarrier']

export function mismatchWith(grid: TerrainGrid, release: ReleaseId, map: MapMeta): string | null {
  if (grid.release !== release) return '地图资源已换版'
  if (grid.scene !== map.scene || grid.zoneId !== map.zoneId) return '场景与当前区域不符'
  if (grid.width !== map.width || grid.height !== map.height || grid.tileSizePx !== map.tileSizePx)
    return '地图尺寸或格子大小不符'
  return null
}

export function parseTerrainGrid(
  text: string, release: ReleaseId, map: MapMeta, portals: readonly PortalBrief[]
): { kind: 'ok'; grid: TerrainGrid } | { kind: 'invalid'; reason: string } {
  let raw: unknown
  try { raw = parseStrictJson(text) }
  catch { return { kind: 'invalid', reason: '地图 JSON 格式错误' } }
  const parsed = tiled.safeParse(raw)
  if (!parsed.success) return { kind: 'invalid', reason: '需要有限正交地图与内嵌地形图块集' }
  const { width, height, tilewidth, tileheight, layers, tilesets: [set] } = parsed.data
  const size = width * height
  if (!Number.isSafeInteger(size) || !Number.isSafeInteger(size * tilewidth * tileheight) ||
      width !== map.width || height !== map.height || tilewidth !== tileheight ||
      tilewidth !== map.tileSizePx || (set.tilewidth ?? tilewidth) !== tilewidth ||
      (set.tileheight ?? tileheight) !== tileheight) {
    return { kind: 'invalid', reason: '地图尺寸或格子大小不符' }
  }
  const logic = layers.filter(layer => layer.name === 'terrain')
  const layer = terrainLayer.safeParse(logic[0])
  if (logic.length !== 1 || !layer.success || layer.data.width !== width ||
      layer.data.height !== height || layer.data.data.length !== size) {
    return { kind: 'invalid', reason: '地形层、格数或图块编号错误' }
  }
  const byGid = new Map<number, Terrain>()
  for (const tile of set.tiles) {
    const name = tile.properties.find(p => p.name === 'terrain')
    const terrain = terrainOrder[tile.id]
    if (!terrain || name?.type !== 'string' || name.value !== terrain ||
        new Set(tile.properties.map(p => p.name)).size !== tile.properties.length ||
        byGid.has(tile.id + 1)) return { kind: 'invalid', reason: '地形图块属性错误或重复' }
    byGid.set(tile.id + 1, terrain)
  }
  const cells: Terrain[] = []
  for (const gid of layer.data.data) {
    const terrain = byGid.get(gid)
    if (!terrain) return { kind: 'invalid', reason: '存在未定义的地形图块' }
    cells.push(terrain)
  }
  const entrances = new Map<number, SceneId>()
  const grid: TerrainGrid = { ...map, release, cells: Object.freeze(cells), portals: entrances }
  for (const { entrance, destination } of portals) {
    const i = tileIndex(grid, entrance)
    if (i < 0 || entrances.has(i) || cells[i] !== 'OpaqueBarrier') {
      return { kind: 'invalid', reason: '入口越界、重复或未设在遮挡格上' }
    }
    const { x, y } = entrance
    if (!((x > 0 && cells[i - 1] === 'Walkable') || (x + 1 < width && cells[i + 1] === 'Walkable') ||
          (y > 0 && cells[i - width] === 'Walkable') || (y + 1 < height && cells[i + width] === 'Walkable'))) {
      return { kind: 'invalid', reason: '入口周围缺少可走格' }
    }
    entrances.set(i, destination)
  }
  return { kind: 'ok', grid: Object.freeze(grid) }
}
