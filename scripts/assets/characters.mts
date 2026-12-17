import { isDeepStrictEqual } from 'node:util'
import { ensure, id, integer, json, label, list, record, skinPattern, unique } from './files.mts'
import { encodePng } from './png.mjs'

const directions = ['S', 'E', 'N', 'W']
const steps = [0, 1, 2]
type Skin = { id: string, name: string, row: number, access: 'public' | 'restricted' | 'retired' }
type Body = { S: string[], N: string[], E: string[] }
type Palette = Map<string, Buffer>

function rows(input: unknown, count: number, path: string) {
  return list(input, path, count, count).map((s, i) => label(s, path + '[' + i + ']', /^[!-~]{16}$/))
}
function palette(input: unknown, path: string) {
  const colors: Palette = new Map()
  for (const [key, hex] of Object.entries(record(input, path))) {
    ensure(/^[!-~]$/.test(key) && key !== '.', path + ' 非法配色符号 ' + key)
    const rgb = label(hex, path + '.' + key, /^#[0-9a-fA-F]{6}$/)
    colors.set(key, Buffer.from(rgb.slice(1) + 'ff', 'hex'))
  }
  return colors
}

// 索引与源稿的所有业务字段共用同一校验。row 由稳定的系列、款式顺序唯一决定。
function catalog(input: unknown, source: boolean, draw: (raw: Record<string, unknown>, skin: Skin, path: string) => void) {
  const file = source ? 'characters.source.json' : 'characters.json'
  const header = record(input, file, source
    ? ['size','defaultSkin','series','bodies','feet'] : ['size','defaultSkin','series','directions','steps'])
  ensure(header.size === 16 && header.defaultSkin === 'default', file + ' size 或 defaultSkin 非法')
  if (!source) ensure(isDeepStrictEqual(header.directions, directions) && isDeepStrictEqual(header.steps, steps),
    file + ' 方向或步态顺序错误')
  const seriesIds = new Set<string>(), ids = new Set<string>()
  const series = list(header.series, file + '.series', 1).map((raw, i) => {
    const prefix = file + '.series[' + i + ']'
    const group = record(raw, prefix, ['id','name','skins'])
    const groupId = id(group.id, prefix + '.id')
    unique(seriesIds, groupId, prefix + '.id')
    const name = label(group.name, prefix + '.name')
    const skins = list(group.skins, prefix + '.skins', 1).map((item, j) => {
      const path = prefix + '.skins[' + j + ']'
      const entry = record(item, path, source
        ? ['id','name','access','body','colors','accessory','showOnBack'] : ['id','name','access','row'])
      const skinId = label(entry.id, path + '.id', skinPattern)
      const row = ids.size
      unique(ids, skinId, path + '.id')
      ensure(row < 1024 && (source || entry.row === row), path + '.row 应为 ' + row + ' 且不能超过 1023')
      const access = entry.access
      ensure(access === 'public' || access === 'restricted' || access === 'retired', path + '.access 非法')
      ensure(skinId !== 'default' || access === 'public', path + ' default 必须公开')
      const skin: Skin = { id: skinId, name: label(entry.name, path + '.name'), row, access }
      draw(entry, skin, path)
      return skin
    })
    return { id: groupId, name, skins }
  })
  ensure(ids.has('default'), file + ' 缺少 default')
  return { size: 16, defaultSkin: 'default', directions, steps, series }
}

export function checkIndex(index: unknown): number {
  let count = 0
  catalog(index, false, () => { count++ })
  return count
}

export function renderCharacters(input: unknown) {
  const source = record(input, 'characters.source.json')
  const templates = new Map<string, Body>()
  for (const [name, template] of Object.entries(record(source.bodies, 'bodies'))) {
    const path = 'bodies.' + name
    const body = record(template, path, ['S','N','E'])
    templates.set(label(name, path, skinPattern), {
      S: rows(body.S, 13, path + '.S'), N: rows(body.N, 13, path + '.N'), E: rows(body.E, 13, path + '.E')
    })
  }
  const feet = list(source.feet, 'feet', 3, 3).map((item, i) => rows(item, 2, 'feet[' + i + ']'))
  const images: Buffer[] = []
  const index = catalog(input, true, (item, skin, path) => {
    const name = label(item.body, path + '.body', skinPattern)
    const template = templates.get(name)
    ensure(template, path + '.body 未声明模板 ' + name)
    const colors = palette(item.colors, path + '.colors')
    const overlay = new Map<number, string>()
    for (const [i, raw] of list(item.accessory, path + '.accessory', 0, 13).entries()) {
      const where = path + '.accessory[' + i + ']'
      const part = record(raw, where, ['row','pixels'])
      const y = integer(part.row, where + '.row', 0, 12)
      ensure(!overlay.has(y), where + '.row 重复')
      overlay.set(y, label(part.pixels, where + '.pixels', /^[!-~]{16}$/))
    }
    ensure(typeof item.showOnBack === 'boolean', path + '.showOnBack 须为布尔值')
    const rgba = Buffer.alloc(192 * 16 * 4)
    const line = (pixels: string, x: number, y: number) => {
      for (let i = 0; i < 16; i++) {
        const symbol = pixels.charAt(i)
        if (symbol === '.') continue
        const color = colors.get(symbol)
        ensure(color, path + '.colors 缺少 ' + symbol + '，像素 (' + (x + i) + ',' + (16 * skin.row + y) + ')')
        rgba.set(color, (y * 192 + x + i) * 4)
      }
    }
    for (const [side, pose] of [template.S, template.E, template.N].entries()) {
      for (const [step, legs] of feet.entries()) {
        const x = (side * 3 + step) * 16, top = step === 0 ? 1 : 0
        pose.forEach((pixels, row) => line(pixels, x, row + top))
        if (side !== 2 || item.showOnBack) {
          for (const [row, pixels] of overlay) line(pixels, x, row + top)
        }
        legs.forEach((pixels, row) => line(pixels, x, row + 14))
        if (side === 1) {
          for (let y = 0; y < 16; y++) for (let i = 0; i < 16; i++) {
            const from = (192 * y + x + i) * 4
            const to = (192 * y + x + 96 + 15 - i) * 4
            rgba.copy(rgba, to, from, from + 4)
          }
        }
      }
    }
    images.push(rgba)
  })
  return { indexText: json(index), png: encodePng(192, images.length * 16, Buffer.concat(images)) }
}
