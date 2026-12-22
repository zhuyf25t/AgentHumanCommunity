import { expect, it } from 'vitest'
import { TileSchema } from '@/apis/world/objects/Tile'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { doorLabels, doorstep, LABEL_GAP, LABEL_HEIGHT, labelWidth } from '@/pages/WorldPage/functions/map/doorLabels'

const size = { width: 40, height: 30 }
const scene = (id: string) => SceneIdSchema.parse(id)
const at = (x: number, y: number) => y * size.width + x

it('joins side-by-side entrances into one door named after its destination', () => {
  const portals = new Map([[at(10, 20), scene('shuimu')], [at(11, 20), scene('shuimu')], [at(12, 20), scene('shuimu')], [at(30, 5), scene('shuimu')]])
  const doors = doorLabels({ ...size, portals }, 800, 600)
  expect(doors.map(door => [door.tile, door.name, door.shown])).toEqual([
    [{ x: 11, y: 20 }, '水木清华', true], [{ x: 30, y: 5 }, '水木清华', true]
  ])
})

it('steps onto the open tile touching the door', () => {
  const door = TileSchema.parse({ x: 0, y: 4 })
  expect(doorstep(door, tile => tile.x === 1 || tile.y === 2)).toEqual({ x: 1, y: 4 })
  expect(doorstep(door, () => false)).toBeNull()
})

it('does not join doors across the left and right edges of the map', () => {
  const portals = new Map([[at(39, 4), scene('foyer')], [at(0, 5), scene('foyer')]])
  expect(doorLabels({ ...size, portals }, 800, 600)).toHaveLength(2)
})

it('keeps labels inside the map and off each other, and shows more when zoomed in', () => {
  const portals = new Map([[at(0, 0), scene('academy')], [at(39, 29), scene('gongzi')], [at(20, 15), scene('stage')], [at(22, 15), scene('foyer')]])
  const small = doorLabels({ ...size, portals }, 320, 240)
  expect(small.map(door => door.shown)).toEqual([true, true, true, false])
  expect(small[0]?.below).toBe(true)
  for (const { tile, name, below } of small) {
    const left = (tile.x + 0.5) / size.width * (320 - labelWidth(name))
    const door = (tile.y + 0.5) / size.height * 240
    const top = below ? door + LABEL_GAP : door - LABEL_GAP - LABEL_HEIGHT
    expect(left).toBeGreaterThanOrEqual(0)
    expect(left + labelWidth(name)).toBeLessThanOrEqual(320)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(top + LABEL_HEIGHT).toBeLessThanOrEqual(240)
  }
  expect(doorLabels({ ...size, portals }, 1280, 960).every(door => door.shown)).toBe(true)
})
