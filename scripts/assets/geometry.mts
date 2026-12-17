import { ensure, id, integer, list, record, unique } from './files.mts'

export type Point = Readonly<{ x: number, y: number }>
export function point(value: unknown, path: string): Point {
  const raw = record(value, path, ['x','y'])
  return { x: integer(raw.x, path + '.x'), y: integer(raw.y, path + '.y') }
}

type Edge = { a: Point, b: Point }
type Polygon = { edges: Edge[], sign: number }

const area = (a: Point, b: Point, p: Point) => (b.x-a.x)*(p.y-a.y) - (b.y-a.y)*(p.x-a.x)
const contains = ({a,b}: Edge, p: Point) => area(a,b,p) === 0 &&
  (p.x-a.x)*(p.x-b.x) <= 0 && (p.y-a.y)*(p.y-b.y) <= 0

function crosses({a,b}: Edge, {a:c,b:d}: Edge) {
  return area(a,b,c)*area(a,b,d) < 0 && area(c,d,a)*area(c,d,b) < 0
}
function polygon(points: Point[], path: string): Polygon {
  const edges = points.map((a, i) => {
    const b = points[(i+1) % points.length]
    ensure(b && (a.x !== b.x || a.y !== b.y), path + ' 第 ' + i + ' 条边退化')
    return { a, b }
  })
  const sign = Math.sign(edges.reduce((sum, {a,b}) => sum + a.x*b.y - b.x*a.y, 0))
  ensure(sign, path + ' 退化或自交')
  for (const [i,e] of edges.entries()) {
    for (const [j,f] of edges.entries()) {
      if (i === j) continue
      const next = (i+1) % edges.length === j
      if (next) ensure(!contains(f,e.a) && !contains(e,f.b), path + ' 相邻边折返')
      else if ((j+1) % edges.length !== i) {
        ensure(!crosses(e,f) && !contains(e,f.a) && !contains(e,f.b), path + ' 自交边 ' + i + ' 与 ' + j)
      }
    }
  }
  return { edges, sign }
}

function interior(shape: Polygon, p: Point) {
  let inside = false
  for (const e of shape.edges) {
    if (contains(e, p)) return false
    const {a,b} = e
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (b.x-a.x)*(p.y-a.y)/(b.y-a.y)) inside = !inside
  }
  return inside
}

// 跨边、顶点切入和完全重合都需要拒绝。仅共用边界且内部位于两侧可以通过。
function enters(first: Polygon, second: Polygon) {
  for (const edge of first.edges) {
    const {a,b} = edge
    const contacts = [a,b]
    for (const other of second.edges) {
      if (crosses(edge, other)) return true
      if (contains(edge,other.a)) contacts.push(other.a)
      if (area(a,b,other.a) === 0 && area(a,b,other.b) === 0) {
        const axis = a.x === b.x ? 'y' : 'x'
        const start = Math.max(Math.min(a[axis],b[axis]), Math.min(other.a[axis],other.b[axis]))
        const end = Math.min(Math.max(a[axis],b[axis]), Math.max(other.a[axis],other.b[axis]))
        const direction = (b[axis]-a[axis])*(other.b[axis]-other.a[axis])*first.sign*second.sign
        if (start < end && direction > 0) return true
      }
    }
    contacts.sort((p,q) => p.x-q.x || p.y-q.y)
    for (const [i,p] of contacts.entries()) {
      const q = contacts[i+1]
      if (q && interior(second,{x:(p.x+q.x)/2,y:(p.y+q.y)/2})) return true
    }
  }
  return false
}

export function checkRegions(input: unknown, zones: ReadonlySet<string>, width: number, height: number) {
  const atlas = record(input, 'atlas/regions.json', ['width','height','regions'])
  ensure(atlas.width === width && atlas.height === height, 'atlas/regions.json 与 campus.png 尺寸不符')
  const ids = new Set<string>()
  const shapes = new Map<string, Polygon>()
  let count = 0
  for (const [i, raw] of list(atlas.regions, 'regions', zones.size, zones.size).entries()) {
    const path = 'regions[' + i + ']'
    const region = record(raw, path, ['zoneId','polygon'])
    const key = id(region.zoneId, path + '.zoneId')
    ensure(zones.has(key), path + ' 未知片区 ' + key)
    unique(ids, key, path)
    const points = list(region.polygon, path + '.polygon', 3, 4096).map((value, j) => {
      const p = point(value, path + '.polygon[' + j + ']')
      ensure(p.x < width && p.y < height, path + ' 顶点越界 ' + j)
      return p
    })
    count += points.length
    ensure(count <= 4096, '区域顶点总数超出 4096')
    const shape = polygon(points, path)
    for (const [neighbor, other] of shapes) {
      ensure(!enters(shape,other) && !enters(other,shape), path + ' 与 ' + neighbor + ' 内部重叠')
    }
    shapes.set(key, shape)
  }
}

export function adjacentCells(at: number, width: number, height: number): number[] {
  const cells: number[] = []
  if (at % width > 0) cells.push(at - 1)
  if (at % width < width - 1) cells.push(at + 1)
  if (at >= width) cells.push(at - width)
  if (at < width * (height - 1)) cells.push(at + width)
  return cells
}

export function flood(data: readonly number[], width: number, height: number, start: number) {
  const cells = new Set<number>()
  if (data[start] !== 1) return cells
  cells.add(start)
  for (const cell of cells) {
    for (const next of adjacentCells(cell, width, height)) {
      if (data[next] === 1) cells.add(next)
    }
  }
  return cells
}
