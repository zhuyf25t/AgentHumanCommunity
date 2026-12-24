import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { checkInspect, parseCampus, readGrid, verifyPortals, type Campus, type Grid } from './campus.mts'
import { checkIndex, renderCharacters } from './characters.mts'
import { ensure, id, json, label, list, parseJson, readBytes, readJson, record, releasePattern, repo, skinPattern, utf8 } from './files.mts'
import { checkRegions } from './geometry.mts'
import { enumerate, manifest, verifyManifest, type Files } from './manifest.mts'
import { decodePng } from './png.mjs'

const scenes = (scene: string) => 'public/scenes/' + scene + '/'
const imageFile = 'public/characters/characters.png'
const indexFile = 'public/characters/characters.json'
const atlasFile = 'public/atlas/campus.png'
const regionsFile = 'public/atlas/regions.json'

// 本次开服的唯一片区清单。保留完整创作源稿，交付包只带选中的地图、门和总图热区。
const openZones = new Set(['auditorium', 'jinchunyuan', 'old-gate'])

function openingCampus(source: Campus): Campus {
  const zones = source.zones.filter(zone => openZones.has(zone.id))
    .map(zone => ({ ...zone, capacity: 50, initiallyOpen: true }))
  ensure(zones.length === openZones.size, '开服片区在校园源稿中缺失')
  return { zones, scenes: source.scenes.filter(scene => openZones.has(scene.zoneId)) }
}

function expected(campus: Campus) {
  const paths = new Set(['campus.json', 'ATTRIBUTION.md', imageFile, indexFile, atlasFile, regionsFile])
  for (const scene of campus.scenes) {
    paths.add(scene.grid)
    for (const file of ['ground.png','foreground.png','inspect.json','map.tmj','portals.json']) {
      paths.add(scenes(scene.id) + file)
    }
  }
  return paths
}

function bytes(files: Files, path: string) {
  const data = files.get(path)
  ensure(data, path + ' 缺失')
  return data
}
function value(files: Files, path: string) {
  return parseJson(utf8.decode(bytes(files,path)), path)
}
function grids(campus: Campus, files: Files) {
  return new Map(campus.scenes.map(scene => [scene.id, readGrid(scene, value(files,scene.grid))]))
}

// 检查完整解码后的帧，确保每帧含人物且西向恰是同一步态东向的镜像。
function checkFrames(pixels: Buffer, rows: number) {
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < 12; col++) {
      let visible = 0
      for (let y = row*16; y < (row+1)*16; y++) {
        for (let i = 0; i < 16; i++) {
          const at = (192*y + 16*col + i)*4
          if (pixels.readUInt8(at+3) > 0) visible++
          if (col >= 9) {
            const east = (192*y + 16*(col-6) + 15-i)*4
            ensure(pixels.readUInt32BE(at) === pixels.readUInt32BE(east),
              imageFile + ' 西向像素错误 (' + (col*16+i) + ',' + y + ')')
          }
        }
      }
      ensure(visible > 0 && visible < 256, imageFile + ' 角色帧缺少像素或透明背景，行 ' + row + ' 列 ' + col)
    }
  }
}

function checkFiles(campus: Campus, files: Files, maps: ReadonlyMap<string, Grid>) {
  const paths = expected(campus)
  for (const file of files.keys()) ensure(paths.has(file), file + ' 包含未声明文件')
  for (const file of paths) ensure(files.has(file), file + ' 缺失')
  verifyPortals(campus, maps)
  const credit = utf8.decode(bytes(files,'ATTRIBUTION.md'))
  ensure(credit.trim(), 'ATTRIBUTION.md 不能为空')
  const atlas = decodePng(bytes(files,atlasFile),atlasFile)
  checkRegions(value(files,regionsFile), new Set(campus.zones.map(z => z.id)), atlas.width, atlas.height)
  const rows = checkIndex(value(files,indexFile))
  const characters = decodePng(bytes(files,imageFile),imageFile)
  ensure(characters.width === 192 && characters.height === 16*rows, imageFile + ' 尺寸与索引不符')
  checkFrames(characters.pixels,rows)
  for (const [scene, grid] of maps) {
    const prefix = scenes(scene)
    if (grid.attribution.includes('OpenStreetMap')) {
      ensure(credit.includes('OpenStreetMap contributors') && credit.includes('https://www.openstreetmap.org/copyright')
        && credit.includes('ODbL'), 'ATTRIBUTION.md 缺少 OpenStreetMap 署名或版权链接')
    }
    for (const file of ['ground.png','foreground.png']) {
      const path = prefix + file
      const image = decodePng(bytes(files,path),path)
      ensure(image.width === grid.width * grid.size && image.height === grid.height * grid.size, path + ' 尺寸与地图不符')
      if (file === 'ground.png') {
        for (let i = 3; i < image.pixels.length; i += 4) {
          if (image.pixels[i] !== 255) {
            const at = (i-3)/4
            throw new Error(path + ' 必须全不透明，像素 (' + at%image.width + ',' + Math.floor(at/image.width) + ')')
          }
        }
      }
    }
    checkInspect(value(files,prefix + 'inspect.json'), grid, prefix + 'inspect.json')
    ensure(isDeepStrictEqual(value(files, prefix + 'map.tmj'), grid.publicGrid), prefix + 'map.tmj 与公开投影不符')
    ensure(isDeepStrictEqual(value(files, prefix + 'portals.json'), grid.publicPortals), prefix + 'portals.json 与公开投影不符')
  }
  return { characters, credit }
}

async function checkSources(root: string, files: Files, pixels: Buffer, credit: string) {
  const contract = record(await readJson(repo,'contract/openapi.json'), 'OpenAPI')
  const components = record(contract.components, 'OpenAPI.components')
  const schemas = record(components.schemas, 'OpenAPI.components.schemas')
  const skinId = record(schemas.SkinId, 'OpenAPI.components.schemas.SkinId')
  ensure(skinId.type === 'string' && skinId.pattern === skinPattern.source, 'OpenAPI 的 SkinId 与角色编号约束不一致')
  const source = await readJson(root,'characters/characters.source.json')
  const built = renderCharacters(source)
  ensure(isDeepStrictEqual(parseJson(built.indexText,indexFile),value(files,indexFile)),
    indexFile + ' 与 characters.source.json 不符')
  const rendered = decodePng(built.png)
  if (!pixels.equals(rendered.pixels)) {
    const at = Math.floor(pixels.findIndex((v,i) => v !== rendered.pixels[i])/4)
    throw new Error(imageFile + ' 与原稿不符，像素 (' + at%192 + ',' + Math.floor(at/192) + ')')
  }
  const editor = decodePng(await readBytes(root, 'tilesets/terrain-tiles.png'), 'terrain-tiles.png')
  ensure(editor.width === 48 && editor.height === 16, 'terrain-tiles.png 尺寸应为 48×16')
  if (basename(root) === 'thu') {
    for (const prefix of ['scenes/auditorium-outdoor/', 'atlas/']) {
      const compressed = prefix === 'atlas/'
      const path = prefix + (compressed ? 'source.osm.json.gz' : 'source.osm.json')
      const original = await readBytes(root, path)
      const raw = compressed ? gunzipSync(original, { maxOutputLength: 67108864 }) : original
      const snapshot = record(parseJson(utf8.decode(raw), path), path)
      const meta = record(snapshot.osm3s, path + '.osm3s')
      const timestamp = label(meta.timestamp_osm_base, path + '.timestamp_osm_base')
      ensure(!snapshot.remark && Number.isFinite(Date.parse(timestamp)) && credit.includes(timestamp)
        && credit.includes(path) && credit.includes(prefix + 'source.overpass.ql'), path + ' 查询或署名时间不符')
      const query = utf8.decode(await readBytes(root, prefix + 'source.overpass.ql'))
      ensure(query.includes('out geom;'), prefix + 'source.overpass.ql 缺少几何查询')
    }
  }
}

// 校验与打包共享这一次读取的字节，源稿在期间被改写时不会污染已验证的结果。
export async function buildRelease(root: string) {
  const files = new Map<string, Buffer>()
  const campusBytes = await readBytes(root, 'campus.json')
  files.set('campus.json',campusBytes)
  const full = parseCampus(value(files, 'campus.json'))
  const opening = basename(root) === 'thu'
  const campus = opening ? openingCampus(full) : full
  if (opening) files.set('campus.json', Buffer.from(json(campus)))
  for (const path of expected(campus)) {
    if (path === 'campus.json' || (path.startsWith('public/') && (path.endsWith('/map.tmj') || path.endsWith('/portals.json')))) continue
    files.set(path,await readBytes(root,path.replace(/^public\//,'')))
  }
  if (opening) {
    const atlas = record(value(files, regionsFile), regionsFile)
    const regions = list(atlas.regions, regionsFile).filter(region =>
      openZones.has(id(record(region, regionsFile).zoneId, 'region.zoneId')))
    files.set(regionsFile, Buffer.from(json({ ...atlas, regions })))
  }
  const maps = grids(campus,files)
  for (const [scene,grid] of maps) {
    files.set(scenes(scene) + 'map.tmj', Buffer.from(json(grid.publicGrid)))
    files.set(scenes(scene) + 'portals.json', Buffer.from(json(grid.publicPortals)))
  }
  const { characters, credit } = checkFiles(campus,files,maps)
  await checkSources(root,files,characters.pixels,credit)
  const meta = manifest(basename(root),files)
  files.set('manifest.json',Buffer.from(json(meta)))
  return { files, release: meta.release }
}

export async function loadVerified(root: string, release: string) {
  const files = await enumerate(root)
  const metadata = bytes(files, 'manifest.json')
  files.delete('manifest.json')
  verifyManifest(parseJson(utf8.decode(metadata), 'manifest.json'), files, release)
  const campus = parseCampus(value(files,'campus.json'))
  checkFiles(campus,files,grids(campus,files))
  files.set('manifest.json',metadata)
  return { files, release }
}

export async function readReady(root: string) {
  const ready = record(await readJson(root,'ready.json'),'ready.json',['release'])
  return label(ready.release,'ready.json.release',releasePattern)
}
export async function loadBundle(root: string) {
  return loadVerified(join(root,'staging'), await readReady(root))
}
