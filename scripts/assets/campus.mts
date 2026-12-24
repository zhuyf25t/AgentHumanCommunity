import { ensure, id, integer, label, list, record, unique } from './files.mts'
import { adjacentCells, flood, point, type Point } from './geometry.mts'
import { checkSize } from './png.mjs'

export type Portal = { entrance: Point, destination: { scene: string, tile: Point } }
type Scene = { id: string, zoneId: string, grid: string, portals: Portal[] }
type Zone = { id: string, name: string, outdoor: string, capacity: number, initiallyOpen: boolean }
export type Campus = { zones: Zone[], scenes: Scene[] }

function portal(input: unknown, path: string): Portal {
  const raw = record(input, path, ['entrance','destination'])
  const target = record(raw.destination, path + '.destination', ['scene','tile'])
  return {
    entrance: point(raw.entrance, path + '.entrance'),
    destination: { scene: id(target.scene, path + '.destination.scene'), tile: point(target.tile, path + '.destination.tile') }
  }
}

export function parseCampus(input: unknown): Campus {
  const campus = record(input, 'campus.json', ['zones','scenes'])
  const zoneIds = new Set<string>(), sceneIds = new Set<string>(), outdoors = new Map<string,string>()
  const zones = list(campus.zones, 'zones', 1).map((value, i) => {
    const path = 'campus.json.zones[' + i + ']'
    const zone = record(value, path, ['id','name','outdoor','capacity','initiallyOpen'])
    const zoneId = id(zone.id, path + '.id')
    unique(zoneIds, zoneId, path + '.id')
    const name = label(zone.name, path + '.name')
    const outdoor = id(zone.outdoor, path + '.outdoor')
    ensure(!outdoors.has(outdoor), path + '.outdoor 重复')
    outdoors.set(outdoor, zoneId)
    const capacity = integer(zone.capacity, path + '.capacity', 1)
    ensure(typeof zone.initiallyOpen === 'boolean', path + '.initiallyOpen 应为布尔值')
    return { id: zoneId, name, outdoor, capacity, initiallyOpen: zone.initiallyOpen }
  })
  const scenes = list(campus.scenes, 'scenes').map((value, i) => {
    const path = 'campus.json.scenes[' + i + ']'
    const scene = record(value, path, ['id','zoneId','grid','portals'])
    const sceneId = id(scene.id, path + '.id')
    const zoneId = id(scene.zoneId, path + '.zoneId')
    unique(sceneIds, sceneId, path + '.id')
    ensure(zoneIds.has(zoneId), path + ' 片区不存在')
    ensure(!outdoors.has(sceneId) || outdoors.get(sceneId) === zoneId, path + ' 室外场景归属错误')
    ensure(scene.grid === 'scenes/' + sceneId + '/map.tmj', path + '.grid 必须指向本场景')
    const portals = list(scene.portals, path + '.portals').map((raw, j) => portal(raw, path + '.portals[' + j + ']'))
    return { id: sceneId, zoneId, grid: scene.grid, portals }
  })
  for (const zone of zones) {
    ensure(!zone.initiallyOpen || sceneIds.has(zone.outdoor), zone.id + ' 开放区必须有室外地图')
  }
  return { zones, scenes }
}

export const terrains = ['Walkable','Barrier','OpaqueBarrier']
export const imagePath = '../../tilesets/terrain-tiles.png'
export function tiledMap(width: number, height: number, size: number, data: readonly number[], reference: Point, attribution: string) {
  return {
    type: 'map', version: '1.10', tiledversion: '1.10.2', orientation: 'orthogonal', renderorder: 'right-down',
    width, height, tilewidth: size, tileheight: size, infinite: false, nextlayerid: 2, nextobjectid: 1,
    properties: [
      { name: 'referenceX', type: 'int', value: reference.x },
      { name: 'referenceY', type: 'int', value: reference.y },
      { name: 'attribution', type: 'string', value: attribution }
    ],
    layers: [{ id: 1, type: 'tilelayer', name: 'terrain', width, height, x: 0, y: 0, visible: true, opacity: 1, data }],
    tilesets: [{
      firstgid: 1, name: 'terrain', image: imagePath, imagewidth: size*3, imageheight: size,
      tilecount: 3, columns: 3, tilewidth: size, tileheight: size, spacing: 0, margin: 0,
      tiles: terrains.map((value, index) => ({ id: index, properties: [{ name: 'terrain', type: 'string', value }] }))
    }]
  }
}

function properties(raw: unknown, path: string, expected: Record<string,string>) {
  const values = new Map<string,unknown>()
  for (const [i,item] of list(raw, path).entries()) {
    const prop = record(item, path + '[' + i + ']', ['name','type','value'])
    const name = label(prop.name, path + '.name')
    ensure(Object.hasOwn(expected, name) && !values.has(name) && expected[name] === prop.type,
      path + ' 未知、重复或类型错误的属性 ' + name)
    values.set(name, prop.value)
  }
  ensure(values.size === Object.keys(expected).length, path + ' 缺少属性')
  return values
}

export type Grid = {
  width: number, height: number, size: number, cells: number[], accessible: Set<number>,
  publicGrid: object, publicPortals: { entrance: Point, destination: string }[],
  entrances: Set<number>, attribution: string
}

export function readGrid(scene: Scene, input: unknown): Grid {
  const path = scene.grid
  const map = record(input, path)
  ensure(map.type === 'map' && map.orientation === 'orthogonal' && map.infinite === false, path + ' 须为有限正交地图')
  const width = integer(map.width, path + '.width', 1)
  const height = integer(map.height, path + '.height', 1)
  const size = integer(map.tilewidth, path + '.tilewidth', 1)
  ensure(map.tileheight === size && width*height <= 1048576, path + ' 非方格或格数过大')
  checkSize(width * size, height * size)
  const props = properties(map.properties, path + '.properties', { referenceX: 'int', referenceY: 'int', attribution: 'string' })
  const x = integer(props.get('referenceX'), path + '.referenceX', 0, width-1)
  const y = integer(props.get('referenceY'), path + '.referenceY', 0, height-1)
  const attribution = label(props.get('attribution'), path + '.attribution')
  const layer = record(list(map.layers, path + '.layers', 1, 1)[0], path + '.layers[0]')
  ensure(layer.type === 'tilelayer' && layer.name === 'terrain' && layer.width === width && layer.height === height
    && layer.x === 0 && layer.y === 0 && !layer.offsetx && !layer.offsety, path + ' 地形图层不匹配')
  const set = record(list(map.tilesets, path + '.tilesets', 1, 1)[0], path + '.tilesets[0]')
  ensure(set.firstgid === 1 && !Object.hasOwn(set,'source') && set.image === imagePath && set.columns === 3 &&
    set.tilecount === 3 && set.tilewidth === size && set.tileheight === size && set.imagewidth === size*3 &&
    set.imageheight === size && set.spacing === 0 && set.margin === 0, path + ' 内嵌逻辑图块集错误')
  const ids = new Set<number>()
  for (const raw of list(set.tiles, path + '.tiles', 3, 3)) {
    const tile = record(raw, path + '.tiles[]', ['id','properties'])
    const local = integer(tile.id, path + '.tile.id', 0, 2)
    ensure(!ids.has(local), path + ' 图块编号重复 ' + local)
    ids.add(local)
    const terrain = properties(tile.properties, path + '.tiles[' + local + ']', { terrain: 'string' })
    ensure(terrain.get('terrain') === terrains[local], path + ' 图块地形错误 ' + local)
  }
  const cells = list(layer.data, path + '.data', width*height, width*height).map((gid, i) =>
    integer(gid, path + ' (' + i%width + ',' + Math.floor(i/width) + ')', 1, 3))
  const accessible = flood(cells, width, height, y*width+x)
  ensure(accessible.size > 0, path + ' 参考格不可站立')
  const entrances = new Set<number>()
  const publicPortals = scene.portals.map(({ entrance, destination }) => {
    const at = entrance.y*width + entrance.x
    const where = path + ' 门格 (' + entrance.x + ',' + entrance.y + ')'
    ensure(entrance.x < width && entrance.y < height && cells[at] === 3, where + ' 必须在 OpaqueBarrier')
    ensure(!entrances.has(at), where + ' 入口重叠')
    ensure(adjacentCells(at,width,height).some(i => accessible.has(i)), where + ' 缺少四邻可达格')
    entrances.add(at)
    return { entrance, destination: destination.scene }
  })

  // 仅用已验证的格网重建公开文件，避免编辑器扩展字段、隐藏路径和锚点外泄。
  const normalized = tiledMap(width,height,size,cells,{x,y},attribution)
  const tilesets = normalized.tilesets.map(({image: _image, ...fields}) => fields)
  const publicGrid = { ...normalized, properties: normalized.properties.filter(p => p.name === 'attribution'), tilesets }
  return { width, height, size, cells, accessible, publicGrid, publicPortals, entrances, attribution }
}

export function verifyPortals(campus: Campus, grids: ReadonlyMap<string,Grid>) {
  const ids = new Map(campus.scenes.map(scene => [scene.id, scene]))
  for (const scene of campus.scenes) for (const { destination: target } of scene.portals) {
    const path = scene.id + ' → ' + target.scene
    const grid = grids.get(target.scene)
    ensure(grid && target.scene !== scene.id && ids.get(target.scene)?.zoneId === scene.zoneId,
      path + ' 门只能连接同区的另一场景')
    const { x, y } = target.tile
    ensure(x < grid.width && y < grid.height && grid.accessible.has(y*grid.width+x), path + ' 锚格不可达')
  }
  for (const zone of campus.zones) {
    const reached = new Set<string>()
    if (ids.has(zone.outdoor)) reached.add(zone.outdoor)
    for (const name of reached) {
      for (const portal of ids.get(name)?.portals ?? []) reached.add(portal.destination.scene)
    }
    const counts = new Map<string,number>()
    let total = 0
    for (const scene of campus.scenes.filter(scene => scene.zoneId === zone.id)) {
      ensure(!zone.initiallyOpen || reached.has(scene.id), scene.id + ' 未接入本区室外入口')
      const count = grids.get(scene.id)?.accessible.size
      ensure(count, scene.id + ' 缺少可达区域')
      counts.set(scene.id, count)
      total += count
    }
    if (counts.size > 0 && total < zone.capacity) {
      console.warn(zone.id + ' 容量 ' + zone.capacity + ' 超出可达格总数，建议上限 ' + total, Object.fromEntries(counts))
    }
  }
}

export function checkInspect(raw: unknown, grid: Grid, path: string) {
  const positions = new Set<number>()
  for (const [i,item] of list(raw,path).entries()) {
    const where = path + '[' + i + ']'
    const value = record(item, where, ['tile','text'])
    const {x,y} = point(value.tile, where + '.tile')
    const at = y*grid.width+x
    ensure(x < grid.width && y < grid.height && !positions.has(at) && !grid.entrances.has(at),
      where + ' 越界或重复占用 (' + x + ',' + y + ')')
    positions.add(at)
    const text = label(value.text, where + '.text')
    ensure([...text].length <= 80, where + ' 文字超过 80 个字符')
  }
}
