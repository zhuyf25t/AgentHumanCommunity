import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildCharacters } from './buildCharacters.mjs'
import { buildMap, fetchSnapshot } from './buildMap.mjs'
import { assets, campusDirectory, exists, json, list, parseJson, readJson, record, safePath } from './files.mts'
import { checkRegions, flood } from './geometry.mts'
import { checkInspect, parseCampus, readGrid, tiledMap, verifyPortals } from './campus.mts'
import { checkRelease } from './checkAssets.mjs'
import { enumerate, manifest, releaseId } from './manifest.mts'
import { activate, install } from './packAssets.mjs'
import { decodePng, encodePng } from './png.mjs'
import { project, rasterize, segmentDistance, chooseReference } from './rasterize.mjs'
import { loadBundle, readReady } from './verify.mts'

const root = await mkdtemp(join(tmpdir(),'ahc-assets-test-'))
after(() => rm(root,{recursive:true,force:true}))
const campus = campusDirectory('thu')
const scene = 'scenes/auditorium-outdoor/'
const stage = join(assets,'staging')
const version = await readReady(assets)

test('开服包仅含约定三区，每区开放 50 人，34 个场景和总图热区一致', async () => {
  const selected = ['auditorium', 'jinchunyuan', 'old-gate']
  const { zones, scenes } = parseCampus(await readJson(stage, 'campus.json'))
  assert.deepEqual(zones.map(z => z.id).sort(), selected)
  assert.ok(zones.every(z => z.initiallyOpen && z.capacity === 50))
  assert.deepEqual(selected.map(zone => scenes.filter(s => s.zoneId === zone).length), [14, 9, 11])
  const atlas = record(await readJson(stage, 'public/atlas/regions.json'), 'atlas')
  assert.deepEqual(list(atlas.regions, 'regions').map(r => record(r, 'region').zoneId).sort(), selected)
  const fresh = parseCampus(await readJson(campus, 'campus.json'))
  assert.deepEqual(scenes, fresh.scenes.filter(s => selected.includes(s.zoneId)))
})

test('PNG 无损往返，保留透明度并拒绝短数据、坏 CRC、尾随数据及极端尺寸', () => {
  const input = Buffer.from([255,0,0,0,0,255,0,255])
  const before = Buffer.from(input)
  const png = encodePng(2,1,input)
  assert.deepEqual(input,before)
  assert.deepEqual(decodePng(png).pixels,before)
  assert.throws(() => encodePng(2,1,input.subarray(0,7)),/字节长度/)
  assert.throws(() => encodePng(999999,1,input),/尺寸/)
  const broken = Buffer.from(png)
  broken.writeUInt8(99,41)
  assert.throws(() => decodePng(broken),/CRC/)
  assert.throws(() => decodePng(png.subarray(0,-12)),/IEND/)
  assert.throws(() => decodePng(Buffer.concat([png,png])),/尾随/)
})

test('源稿重复生成相同角色索引、图集、镜像和脚步', async () => {
  const input = await readJson(campus,'characters/characters.source.json')
  const {indexText,png} = buildCharacters(input)
  assert.equal(indexText,await readFile(join(campus,'characters/characters.json'),'utf8'))
  const sprite = decodePng(png)
  assert.deepEqual(sprite,decodePng(await readFile(join(campus,'characters/characters.png'))))
  const sourceGroups = list(record(input,'source').series,'series')
  const rowCount = sourceGroups.flatMap(group => list(record(group,'series').skins,'skins')).length
  assert.deepEqual([sprite.width,sprite.height],[192,rowCount * 16])
  const index = record(parseJson(indexText,'index'),'index')
  const groups = list(index.series,'series')
  const skins = list(record(groups[0],'campus').skins,'skins')
  assert.equal(record(skins[3],'coder').id,'campus.coder')
  assert.equal(record(skins[3],'coder').row,3)
  for (let y = 0; y < sprite.height; y++) for (let x = 0; x < 16; x++) {
    assert.equal(sprite.pixels.readUInt32BE(4*(192*y+80+x)),sprite.pixels.readUInt32BE(4*(192*y+191-x)))
  }
})

test('不存在的身体模板、未知颜色、重复编号、多余字段和越界配饰均失败', async () => {
  const source = record(await readJson(campus,'characters/characters.source.json'),'source')
  const campusSeries = record(list(source.series,'series')[0],'campus')
  const skins = list(campusSeries.skins,'skins')
  const first = record(skins[0],'skin')
  const templates = record(source.bodies,'bodies')
  delete templates.owl
  assert.throws(() => buildCharacters(source),/body.*owl/)
  source.series = [campusSeries]
  first.id = 'campus.runner'
  assert.throws(() => buildCharacters(source),/重复/)
  first.id = 'anything'
  assert.throws(() => buildCharacters(source),/缺少 default/)
  first.id = 'default'
  first.extra = true
  assert.throws(() => buildCharacters(source))
  delete first.extra
  first.accessory = [{ row:13, pixels:'...............z' }]
  assert.throws(() => buildCharacters(source),/row/)
  first.accessory = [{ row:12, pixels:'...............z' }]
  assert.throws(() => buildCharacters(source),/缺少 z/)
  first.accessory = []
  const added = {...first,id:'campus.old'}
  campusSeries.skins = [...skins,added]
  const built = buildCharacters(source)
  assert.equal(decodePng(built.png).height,144)
  assert.doesNotMatch(built.indexText,/"access"/)
})

test('离线快照两次试建相同，草稿使用固定参考格与三色预览瓦片', async () => {
  const snapshot = await readJson(campus,scene+'source.osm.json')
  const first = buildMap(snapshot), second = buildMap(snapshot)
  assert.deepEqual(first,second)
  assert.deepEqual(decodePng(first.editorTiles),decodePng(await readFile(join(campus,'tilesets/terrain-tiles.png'))))
  const map = record(parseJson(first.mapText,'map.tmj'),'map')
  const properties = list(map.properties,'properties')
  assert.deepEqual(properties.slice(0,2).map(p => record(p,'prop').value),[61,35])
  const data = list(record(list(map.layers,'layers')[0],'layer').data,'terrain')
  assert.equal(data.length,7500)
  assert.equal(data[3750],3)
  assert.throws(() => buildMap({...record(snapshot,'snapshot'),remark:'error'}),/错误说明/)
})

test('模拟取数失败或错误响应，旧快照和正式地图不变', async () => {
  const directory = join(root,'draft')
  await cp(join(campus,scene),join(directory,scene),{recursive:true})
  await assert.rejects(fetchSnapshot(directory,async () => {throw new Error('offline')}),/offline/)
  await assert.rejects(fetchSnapshot(directory,async () => new Response('{"remark":"quota"}')),/错误说明/)
  for (const file of ['source.osm.json','map.tmj','source.overpass.ql']) {
    assert.deepEqual(await readFile(join(directory,scene,file)),await readFile(join(campus,scene,file)))
  }
})

test('桥面优先于水域，多边形内院可站立但不连通，投影方向和退化线段正确', () => {
  /** @param {number} x @param {number} y */
  const p = (x,y) => ({lat:-y/110540,lon:x/111320})
  /** @param {number} size */
  const square = size => [p(-size,-size),p(size,-size),p(size,size),p(-size,size),p(-size,-size)]
  const hall = {id:1,type:'way',tags:{building:'yes',name:'大礼堂','name:zh':'大礼堂'},geometry:square(6)}
  const water = {id:2,type:'way',tags:{natural:'water'},geometry:square(22)}
  const bridge = {id:3,type:'way',tags:{highway:'path',bridge:'yes'},geometry:[p(8,0),p(25,0)]}
  const at = 37*100 + 56
  assert.equal(rasterize([hall,water]).gids[at],2)
  assert.equal(rasterize([hall,bridge,water]).gids[at],1)
  assert.throws(() => rasterize([hall,{...hall,id:4}]),/唯一/)
  assert.throws(() => rasterize([{...hall,geometry:square(4).slice(0,4)}]),/未闭合/)
  const ring = {
    id:4,type:'relation',tags:{...hall.tags,type:'multipolygon'},members:[
      { type:'way',ref:10,role:'outer',geometry:square(8).slice(0,3) },
      { type:'way',ref:11,role:'outer',geometry:square(8).slice(2).reverse() },
      { type:'way',ref:12,role:'inner',geometry:square(4) }
    ]
  }
  const data = rasterize([ring]).gids
  assert.equal(data[3750],1)
  assert.equal(flood(data,100,75,0).has(3750),false)
  assert.deepEqual(project(-1,1,0,0),{x:111320,y:110540})
  assert.equal(segmentDistance({x:3,y:4},{x:0,y:0},{x:0,y:0}),5)
  assert.deepEqual(chooseReference([1,1,1,1,3,1,1,1,1],3,3),{x:1,y:0})
  assert.throws(() => chooseReference([3,2],2,1),/参考格/)
})

test('热点拒绝退化、自交、越界、内部重叠和完全重合，允许合法共边', () => {
  const a = [{x:1,y:1},{x:5,y:1},{x:5,y:5},{x:1,y:5}]
  /** @param {typeof a} polygon */
  const check = polygon => checkRegions({width:10,height:10,regions:[
    {zoneId:'a',polygon:a},{zoneId:'b',polygon}
  ]},new Set(['a','b']),10,10)
  check(a.map(p => ({x:p.x+4,y:p.y})))
  assert.throws(() => check(a.map(p => ({x:p.x+3,y:p.y}))),/重叠/)
  assert.throws(() => check([...a].reverse()),/重叠/)
  assert.throws(() => check(a.map(p => ({x:p.x+5,y:p.y}))),/越界/)
  assert.throws(() => check([{x:1,y:1},{x:8,y:6},{x:2,y:6},{x:8,y:1}]),/自交/)
  assert.throws(() => check([{x:1,y:1},{x:2,y:2},{x:3,y:3}]),/退化/)
})

test('严格校验 JSON、片区、同区跨场景门、目标锚点和门口四邻', () => {
  assert.throws(() => parseJson('{"x":1,"\\u0078":2}','duplicate'),/重复/)
  const zones = [{id:'a',name:'甲',capacity:2,initiallyOpen:true,outdoor:'garden'},
    {id:'b',name:'乙',capacity:2,initiallyOpen:false,outdoor:'park'}]
  const door = {entrance:{x:1,y:0},destination:{scene:'hall',tile:{x:0,y:0}}}
  const indoor = {id:'hall',zoneId:'a',grid:'scenes/hall/map.tmj',portals:[]}
  const outdoor = {id:'garden',zoneId:'a',grid:'scenes/garden/map.tmj',portals:[door]}
  const map = tiledMap(2,1,16,[1,3],{x:0,y:0},'test')
  const grid = readGrid(outdoor,map)
  const grids = new Map([['garden',grid],['hall',readGrid(indoor,map)]])
  verifyPortals(parseCampus({zones,scenes:[indoor,outdoor]}),grids)
  assert.deepEqual(grid.publicPortals,[{entrance:door.entrance,destination:'hall'}])
  assert.throws(() => checkInspect([{tile:door.entrance,text:'abc'}],grid,'inspect'),/占用/)
  assert.throws(() => readGrid({...outdoor,portals:[door,door]},map),/入口重叠/)
  assert.throws(() => readGrid(outdoor,tiledMap(2,2,16,[2,3,1,2],{x:0,y:1},'test')),/四邻/)
  assert.throws(() => parseCampus({zones:[{...zones[0],initiallyOpen:'true'}],scenes:[outdoor]}),/布尔值/)
  assert.throws(() => parseCampus({zones,scenes:[indoor,outdoor,outdoor]}),/重复/)
  assert.throws(() => verifyPortals(parseCampus({zones,scenes:[{...indoor,zoneId:'b'},outdoor]}),grids),/同区/)
  assert.throws(() => verifyPortals(parseCampus({zones,scenes:[indoor,{...outdoor,portals:[]}]}),grids),/未接入/)
  door.destination.tile.x = 1
  assert.throws(() => verifyPortals(parseCampus({zones,scenes:[indoor,outdoor]}),grids),/锚格/)
})

test('发行标识与枚举顺序无关，换内容会变化，复算摘要也无法泄露内部字段', async () => {
  await checkRelease(stage,version)
  const dir = join(root,'wrong')
  await cp(stage,dir,{recursive:true})
  const files = await enumerate(dir)
  files.delete('manifest.json')
  const meta = manifest('thu',files)
  assert.equal(releaseId('thu',[...meta.files].reverse()),version)
  const path = 'public/' + scene + 'map.tmj'
  const internal = await readFile(join(dir,scene,'map.tmj'))
  files.set(path,internal)
  const corrupt = manifest('thu',files)
  assert.notEqual(corrupt.release,version)
  await writeFile(join(dir,path),internal)
  await writeFile(join(dir,'manifest.json'),json(corrupt))
  await assert.rejects(checkRelease(dir,corrupt.release),/公开投影/)
  await writeFile(join(dir,'extra.txt'),'unlisted')
  await assert.rejects(checkRelease(dir,corrupt.release),/清单/)
})

test('正确摘要仍不能放行被裁掉一行的前景、互换的皮肤行或新增锚点字段', async () => {
  const dir = join(root,'broken')
  await cp(stage,dir,{recursive:true})
  const files = await enumerate(dir)
  files.delete('manifest.json')
  /** @param {string} path @param {Buffer} bytes @param {RegExp} reason */
  async function rejectChange(path,bytes,reason) {
    const original = await readFile(join(dir,path))
    await writeFile(join(dir,path),bytes)
    files.set(path,bytes)
    const meta = manifest('thu',files)
    await writeFile(join(dir,'manifest.json'),json(meta))
    await assert.rejects(checkRelease(dir,meta.release),reason)
    files.set(path,original)
    await writeFile(join(dir,path),original)
  }
  const foreground = 'public/' + scene + 'foreground.png'
  const {width,height,pixels} = decodePng(await readFile(join(dir,foreground)))
  await rejectChange(foreground,encodePng(width,height-1,pixels.subarray(0,-width*4)),/foreground.png.*尺寸/)
  const index = 'public/characters/characters.json'
  const source = record(await readJson(dir,index),'characters')
  const list0 = record(list(source.series,'series')[0],'series[0]')
  const skins = list(list0.skins,'skins')
  record(skins[0],'first').row = 1
  record(skins[1],'second').row = 0
  await rejectChange(index,Buffer.from(json(source)),/row/)
  const portals = 'public/' + scene + 'portals.json'
  const withAnchor = [{entrance:{x:50,y:43},destination:'hall',anchor:{x:0,y:0}}]
  await rejectChange(portals,Buffer.from(json(withAnchor)),/portals.json.*公开投影/)
  for (const path of ['../map.tmj','/foo','x//y','C:/private','a\\b','NUL.txt','a/./b']) {
    assert.throws(() => safePath(path),/路径/)
  }
})

test('离线安装与提交分离，竞争提交只能有一位成功，活动和在读槽受到保护', async () => {
  const dir = join(root,'deployment')
  await install(assets,dir)
  assert.equal(await exists(join(dir,'candidate.json')),false)
  await loadBundle(dir)
  const results = await Promise.allSettled([activate(dir),activate(dir)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length,1)
  const candidate = record(await readJson(dir,'candidate.json'),'candidate')
  assert.deepEqual(candidate,{slot:'a',release:version})
  assert.equal(await exists(join(dir,'active.json')),false)
  await checkRelease(join(dir,'a'),version)
  await rm(join(dir,'candidate.json'))
  const active = {slot:'a',release:'rel-' + 'f'.repeat(64),zones:{},pending:[]}
  await writeFile(join(dir,'active.json'),json(active))
  await mkdir(join(dir,'.reading-b'))
  await assert.rejects(activate(dir),/读取/)
  await rm(join(dir,'.reading-b'),{recursive:true})
  await activate(dir)
  assert.deepEqual(await readJson(dir,'candidate.json'),{slot:'b',release:version})
  assert.deepEqual(await readJson(dir,'active.json'),active)
  await checkRelease(join(dir,'a'),version)
  await checkRelease(join(dir,'b'),version)
})
