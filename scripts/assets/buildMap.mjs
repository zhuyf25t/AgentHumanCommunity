import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { tiledMap } from './campus.mts'
import { atomic, campusDirectory, cli, ensure, id, json, parseJson, readBytes, readJson, utf8, writeNew } from './files.mts'
import { snapshotData } from './geography.mts'
import { encodePng } from './png.mjs'
import { chooseReference, rasterize } from './rasterize.mjs'

const scene = 'scenes/auditorium-outdoor'
const attribution = '© OpenStreetMap contributors (ODbL)'
const endpoint = 'https://overpass-api.de/api/interpreter'

/** @param {unknown} snapshot */
export function buildMap(snapshot) {
  const { elements } = snapshotData(snapshot)
  const { gids } = rasterize(elements)
  const reference = chooseReference(gids,100,75)
  const mapText = json(tiledMap(100,75,16,gids,reference,attribution))
  const rgba = Buffer.alloc(48*16*4)
  for (let i = 0; i < 48*16; i++) {
    const x = i%48
    rgba.writeUInt32BE(x < 16 ? 0x8fcf6bff : x < 32 ? 0x5aa7d9ff : 0xb5655aff, i*4)
  }
  return { mapText, editorTiles: encodePng(48,16,rgba) }
}

/** 审核过的查询保持原样。原始响应本身含快照时间，整体原子替换，失败不覆盖。
 * @param {string} [root] @param {typeof fetch} [request] */
export async function fetchSnapshot(root = campusDirectory('thu'), request = fetch) {
  const query = utf8.decode(await readBytes(root, scene + '/source.overpass.ql'))
  ensure(query.includes('大礼堂') && query.includes('out geom;') && query.includes('->.hall;'), '缺少大礼堂定位查询')
  const reply = await request(endpoint,{
    method: 'POST', headers: { Accept: 'application/json', 'User-Agent': 'AgentHumanCommunity/1.0 (map import)' },
    body: new URLSearchParams({ data: query }), redirect: 'error', signal: AbortSignal.timeout(65000)
  })
  ensure(reply.ok && reply.body, 'Overpass HTTP ' + reply.status)
  const parts = []
  let length = 0
  for await (const chunk of reply.body) {
    length += chunk.byteLength
    ensure(length <= 16777216,'地图响应过大')
    parts.push(chunk)
  }
  const bytes = Buffer.concat(parts)
  const raw = parseJson(utf8.decode(bytes),'Overpass response')
  const { time } = snapshotData(raw)
  buildMap(raw)
  await atomic(join(root,scene,'source.osm.json'),bytes)
  console.log('取数成功 ' + time + '，请复核 ATTRIBUTION.md 中的时间与修订号')
}

/** @param {readonly string[]} args */
export async function main(args) {
  const { values } = parseArgs({ args: [...args], options: {
    campus: { type: 'string' }, scene: { type: 'string' }, fetch: { type: 'boolean', default: false }
  } })
  const root = campusDirectory(values.campus)
  const sceneId = id(values.scene,'--scene')
  ensure(values.campus === 'thu' && sceneId === 'auditorium-outdoor','此采样器只针对清华大礼堂')
  if (values.fetch) await fetchSnapshot(root)
  const { mapText, editorTiles } = buildMap(await readJson(root,scene + '/source.osm.json'))
  const draft = await mkdtemp(join(tmpdir(),'ahc-map-'))
  await mkdir(join(draft,scene),{recursive:true})
  await mkdir(join(draft,'tilesets'))
  await writeNew(join(draft,scene,'map.tmj'),mapText)
  await writeNew(join(draft,'tilesets/terrain-tiles.png'),editorTiles)
  console.log('草稿已生成，正式地图保持不变 ' + draft)
}

cli(import.meta.url,main)
