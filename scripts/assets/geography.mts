import { ensure, integer, label, list, record, unique } from './files.mts'
import { type Point } from './geometry.mts'

export type Geo = Readonly<{ lat: number, lon: number }>
type Gid = 1 | 2 | 3
type Part = { role: 'outer' | 'inner', points: Geo[] }
type Base = { id: number, tags: Readonly<Record<string,string>> }
type Feature = Base & ({ type: 'way', points: Geo[] } | { type: 'relation', parts: Part[] })
type Shape = { priority: number, gid: Gid, contains: (p: Point) => boolean }

export function project(lat: number, lon: number, lat0: number, lon0: number): Point {
  return { x: (lon-lon0)*111320*Math.cos(lat0*Math.PI/180), y: (lat0-lat)*110540 }
}
const same = (a: Geo, b: Geo) => a.lat === b.lat && a.lon === b.lon
function ends(points: Geo[]) {
  const first = points[0], last = points.at(-1)
  ensure(first && last, '空坐标序列')
  return { first, last }
}
function closed(points: Geo[]) {
  const { first, last } = ends(points)
  return points.length >= 4 && same(first,last)
}

function line(raw: unknown, path: string): Geo[] {
  return list(raw, path, 2).map((value,i) => {
    const p = record(value, path + '[' + i + ']')
    ensure(typeof p.lat === 'number' && Math.abs(p.lat) <= 90 && typeof p.lon === 'number' && Math.abs(p.lon) <= 180,
      path + ' 经纬度缺失或越界 ' + i)
    return { lat: p.lat, lon: p.lon }
  })
}

function parseFeature(value: unknown, i: number): Feature {
  const path = 'elements[' + i + ']'
  const raw = record(value, path)
  const id = integer(raw.id, path + '.id', 1, Number.MAX_SAFE_INTEGER)
  const tags: Record<string,string> = {}
  // Overpass 也会返回未独立标注的关系成员 way。
  if (raw.tags !== undefined) {
    for (const [key,tag] of Object.entries(record(raw.tags,path + '.tags'))) {
      ensure(key !== '__proto__' && key.length > 0 && typeof tag === 'string', path + '.tags.' + key + ' 标签非法')
      tags[key] = tag
    }
  }
  if (raw.type === 'way') {
    const points = line(raw.geometry,path + '.geometry')
    if (raw.nodes !== undefined) list(raw.nodes,path + '.nodes',points.length,points.length)
    ensure(!tags.building || closed(points), path + ' 建筑外环未闭合 ' + id)
    return { id, type: 'way', tags, points }
  }
  ensure(raw.type === 'relation' && tags.type === 'multipolygon', path + ' 未知要素类型')
  const parts = list(raw.members,path + '.members',1).map((member,j): Part => {
    const field = path + '.members[' + j + ']'
    const part = record(member,field)
    ensure(part.type === 'way' && (part.role === 'outer' || part.role === 'inner' || part.role === ''), field + ' 不是环成员')
    integer(part.ref,field + '.ref',1,Number.MAX_SAFE_INTEGER)
    return { role: part.role === 'inner' ? 'inner' : 'outer', points: line(part.geometry,field + '.geometry') }
  })
  ensure(parts.some(p => p.role === 'outer'), path + ' 缺少外环')
  return { id, type: 'relation', tags, parts }
}

function rings(feature: Feature, role: Part['role']) {
  if (feature.type === 'way') return role === 'outer' && closed(feature.points) ? [feature.points] : []
  const parts = feature.parts.filter(p => p.role === role).map(p => p.points.slice())
  const result: Geo[][] = []
  for (let ring = parts.pop(); ring; ring = parts.pop()) {
    while (!same(ends(ring).first, ends(ring).last)) {
      const end = ends(ring).last
      const index = parts.findIndex(p => same(ends(p).first,end) || same(ends(p).last,end))
      ensure(index >= 0, 'relation ' + feature.id + ' ' + role + ' 环未闭合')
      const piece = parts.splice(index,1)[0]
      ensure(piece, '关系成员缺失')
      if (!same(ends(piece).first,end)) piece.reverse()
      for (const p of piece.slice(1)) ring.push(p)
    }
    ensure(closed(ring), 'relation ' + feature.id + ' 退化环')
    result.push(ring)
  }
  return result
}

function centerOf(features: Feature[]) {
  const halls = features.filter(e => e.tags.building && (e.tags.name === '大礼堂' || e.tags['name:zh'] === '大礼堂'))
  const hall = halls[0]
  ensure(hall && halls.length === 1, '大礼堂必须唯一，实际 ' + halls.length)
  const points = rings(hall,'outer').flatMap(loop => loop.slice(0,-1))
  ensure(points.length >= 3, '大礼堂缺少外环顶点')
  const sum = points.reduce((a,b) => ({ lat: a.lat + b.lat, lon: a.lon + b.lon }), { lat: 0, lon: 0 })
  return { lat: sum.lat / points.length, lon: sum.lon / points.length }
}

export function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x-a.x, dy = b.y-a.y
  const n = dx*dx + dy*dy
  const t = n === 0 ? 0 : Math.min(1,Math.max(0,((p.x-a.x)*dx + (p.y-a.y)*dy)/n))
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)
}

function inside(point: Point, paths: Point[][]) {
  let covered = false
  for (const path of paths) for (const [i,b] of path.entries()) {
    const a = path[i-1]
    if (!a) continue
    if (segmentDistance(point,a,b) <= 1e-8) return true
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x-a.x)*(point.y-a.y)/(b.y-a.y) + a.x) covered = !covered
  }
  return covered
}

const widths = new Map<string,number>([
  ['footway',3], ['path',3], ['steps',3], ['cycleway',3],
  ['pedestrian',5], ['living_street',5], ['service',5],
  ['residential',7], ['tertiary',7], ['secondary',7], ['unclassified',7]
])

function shape(feature: Feature, origin: Geo): Shape | undefined {
  const t = feature.tags
  const xy = (p: Geo) => project(p.lat,p.lon,origin.lat,origin.lon)
  const area = feature.type === 'relation' || closed(feature.points)
  const polygon = (priority: number, gid: Gid): Shape => {
    const paths = [...rings(feature,'outer'),...rings(feature,'inner')].map(r => r.map(xy))
    return { priority, gid, contains: p => inside(p, paths) }
  }
  const stroke = (priority: number, gid: Gid, width: number): Shape | undefined => {
    if (feature.type !== 'way') return
    const path = feature.points.map(xy)
    return { priority, gid, contains: p => path.some((b,i) => {
      const a = path[i-1]
      return a && segmentDistance(p,a,b) <= width/2
    }) }
  }
  if (area && t.building) return polygon(1,3)
  const road = widths.get(t.highway ?? '')
  const plaza = area && (t.place === 'square' || t['area:highway'] !== undefined || (t.highway === 'pedestrian' && t.area !== 'no'))
  const bridge = t.bridge && t.bridge !== 'no'
  if (area && (t['man_made'] === 'bridge' || (bridge && t.area === 'yes'))) return polygon(2,1)
  if (area && (t.natural === 'water' || t.waterway === 'riverbank' || t.water !== undefined)) return polygon(3,2)
  if (t.waterway === 'river' || t.waterway === 'stream' || t.waterway === 'canal') return stroke(3,2,4)
  if (road && !plaza && !(area && t.area === 'yes')) {
    if ((t.tunnel && t.tunnel !== 'no') || t.layer?.startsWith('-')) return
    const width = Number(/^\s*(\d+(?:\.\d+)?)\s*m?\s*$/.exec(t.width ?? '')?.[1])
    return stroke(bridge ? 2 : 4,1,Number.isFinite(width) && width > 0 ? width : road)
  }
  if (plaza) return polygon(5,1)
  if (t.natural === 'tree_row') return stroke(6,3,3)
  if (area && (t.natural === 'wood' || t.natural === 'scrub' || t.landuse === 'forest')) return polygon(6,3)
}

export function sample(elements: readonly unknown[]) {
  const features = list(elements,'elements',1).map(parseFeature)
  const ids = new Set<string>()
  for (const feature of features) unique(ids, feature.type + '/' + feature.id, 'OSM')
  const center = centerOf(features)
  const shapes = features.map(f => shape(f,center)).filter(s => s !== undefined).sort((a,b) => a.priority-b.priority)
  const gids = Array.from({ length: 7500 }, (_,i): Gid => {
    const p = { x: 2*(i%100)-99, y: 2*Math.floor(i/100)-74 }
    return shapes.find(s => s.contains(p))?.gid ?? 1
  })
  return { center, gids }
}

export function snapshotData(raw: unknown) {
  const data = record(raw, 'source.osm.json')
  ensure(!Object.hasOwn(data,'remark') && !Object.hasOwn(data,'error'), 'OSM 响应包含错误说明')
  const time = label(record(data.osm3s, 'osm3s').timestamp_osm_base,
    'osm3s.timestamp_osm_base', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  ensure(Number.isFinite(Date.parse(time)) && new Date(time).toISOString() === time.replace('Z','.000Z'), 'OSM 时间非法')
  return { time, elements: list(data.elements,'elements',1) }
}
