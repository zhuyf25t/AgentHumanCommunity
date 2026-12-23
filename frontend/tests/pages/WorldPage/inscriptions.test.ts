import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from '@/apis/world/objects/campus/ZoneId'
import { inscriptionLines } from '@/pages/WorldPage/functions/map/inscriptionLines'
import { loadInscriptions } from '@/pages/WorldPage/functions/map/inscriptions'
import { todayNote } from '@/pages/WorldPage/functions/map/todayNote'
import type { ZoneInscriptions } from '@/pages/WorldPage/objects/map/ZoneInscriptions'

type Point = { tile: { x: number; y: number }; text: string }
type Campus = { zones: { id: string }[]; scenes: { id: string; zoneId: string }[] }

const staging = '../assets/staging/'
const campus = JSON.parse(readFileSync(staging + 'campus.json', 'utf8')) as Campus
const pointsOf = (scene: string) =>
  JSON.parse(readFileSync(staging + 'public/scenes/' + scene + '/inspect.json', 'utf8')) as Point[]
const volumes = import.meta.glob<{ default: ZoneInscriptions }>(
  '../../../src/pages/WorldPage/objects/map/inscriptions/*.ts', { eager: true })
const book = Object.entries(volumes).map(([path, volume]) =>
  ({ zone: path.slice(path.lastIndexOf('/') + 1, -'.ts'.length), scenes: volume.default }))
// 「通过此门」是早先的按钮名，如今点门就会走过去，指路的文字按现在的操作写。
const quoted = (text: string) => text.match(/[「“][^」”]+[」”]/g)
  ?.map(part => part.slice(1, -1).replace(/[。！？]$/, '')).filter(words => words !== '通过此门') ?? []

it('地图里每一个查看点都能读到合乎限制的文字', async () => {
  expect(readdirSync(staging + 'public/scenes').sort()).toEqual(campus.scenes.map(scene => scene.id).sort())
  let points = 0
  for (const { id, zoneId } of campus.scenes) {
    const inscribe = await loadInscriptions(ZoneIdSchema.parse(zoneId), SceneIdSchema.parse(id))
    for (const { text } of pointsOf(id)) {
      const shown = inscribe(text)
      points++
      expect(Array.from(shown).length, id + '：' + shown).toBeLessThanOrEqual(80)
      expect(shown.trim(), id).toBe(shown)
      expect(shown, id).not.toMatch(/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u)
      // 引号里是物件上写着的字，属于地图事实，改写时要原样留下。
      for (const words of quoted(text)) expect(shown, id).toContain(words)
    }
  }
  expect(points).toBeGreaterThan(500)
})

it('文案册与地图一处对一处，不多也不漏', () => {
  expect(book.map(volume => volume.zone).sort()).toEqual(campus.zones.map(zone => zone.id).sort())
  for (const { zone, scenes } of book) for (const [scene, lines] of Object.entries(scenes)) {
    expect(campus.scenes.find(entry => entry.id === scene)?.zoneId, scene).toBe(zone)
    const originals = pointsOf(scene).map(point => point.text)
    for (const original of Object.keys(lines)) expect(originals, scene).toContain(original)
    expect(new Set(Object.values(lines)).size, scene).toBe(Object.keys(lines).length)
  }
  // 照用原文的也要登记，「共几处、看过几处」才数得准。
  for (const { id, zoneId } of campus.scenes) {
    const lines = book.find(volume => volume.zone === zoneId)?.scenes[id] ?? {}
    expect(Object.keys(lines).sort(), id).toEqual([...new Set(pointsOf(id).map(point => point.text))].sort())
  }
})

it('原文改过、场景或片区不认识时，照实显示地图里的文字', async () => {
  const zone = ZoneIdSchema.parse('auditorium')
  const stage = await loadInscriptions(zone, SceneIdSchema.parse('stage'))
  const [first] = pointsOf('stage')
  if (!first) throw new Error('舞台没有查看点')
  expect(stage(first.text)).not.toBe(first.text)
  expect(stage(first.text + '。')).toBe(first.text + '。')
  expect(stage('constructor')).toBe('constructor')
  const elsewhere = await loadInscriptions(zone, SceneIdSchema.parse('bakery'))
  expect(elsewhere(first.text)).toBe(first.text)
  const unknown = await loadInscriptions(ZoneIdSchema.parse('not-a-zone'), SceneIdSchema.parse('stage'))
  expect(unknown(first.text)).toBe(first.text)
})

it('今日一处：同一天人人相同，只取开放片区里读得懂的文字，换天会换', async () => {
  const open = ['taoli', 'auditorium', 'jinchunyuan']
  const days = Array.from({ length: 30 }, (_, i) => '2027-1-' + (i + 1))
  const notes = await Promise.all(days.map(day => todayNote(open, day)))
  const again = await Promise.all(days.map(day => todayNote([...open].reverse(), day)))
  expect(again).toEqual(notes)
  for (const note of notes) {
    if (!note) throw new Error('没有挑出文字')
    expect(open).toContain(note.zone)
    const lines = book.find(volume => volume.zone === note.zone)?.scenes[note.scene] ?? {}
    expect(Object.values(lines)).toContain(note.text)
    expect(note.text).not.toMatch(/箭头|返回总图/)
  }
  expect(new Set(notes.map(note => note?.text)).size).toBeGreaterThan(20)
  expect(new Set(notes.map(note => note?.zone)).size).toBe(open.length)
  expect(await todayNote([], '2027-1-1')).toBeNull()
  expect(await todayNote(['not-a-zone'], '2027-1-1')).toBeNull()
})

it('按句分行，引号里的话不拆开，连起来一字不差', () => {
  expect(inscriptionLines('半个西瓜旁有张纸条：「四个人分。晚课下了来拿！」刀还没动。'))
    .toEqual(['半个西瓜旁有张纸条：「四个人分。晚课下了来拿！」', '刀还没动。'])
  expect(inscriptionLines('没有句号')).toEqual(['没有句号'])
  expect(inscriptionLines('真的？！好。')).toEqual(['真的？！', '好。'])
  for (const { scenes } of book) for (const lines of Object.values(scenes)) for (const text of Object.values(lines))
    expect(inscriptionLines(text).join('')).toBe(text)
})
