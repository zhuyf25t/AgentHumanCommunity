import { TileSchema, type Tile } from '@/apis/world/objects/Tile'
import type { SceneId } from '@/apis/world/objects/campus/SceneId'
import { sceneName } from '@/features/world/functions/sceneName'
import type { DoorLabel } from '../../objects/map/DoorLabel'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'

type Box = { left: number; top: number; right: number; bottom: number }
type Doors = Pick<TerrainGrid, 'width' | 'height' | 'portals'>

export const LABEL_HEIGHT = 18
export const LABEL_GAP = 8

/** 名牌大约多宽：每字 11px，加左右留白和边线。 */
export function labelWidth(name: string): number {
  return Array.from(name).length * 11 + 14
}

// 一扇门常占并排几格。相邻且通往同一处的合成一扇，取正中那格。
function doorsOf({ width, portals }: Doors): { x: number; y: number; scene: SceneId }[] {
  const left = new Map(portals)
  const doors: { x: number; y: number; scene: SceneId }[] = []
  for (const [start, scene] of portals) {
    if (!left.delete(start)) continue
    const cells = [start]
    for (const cell of cells) {
      const x = cell % width
      for (const next of [cell - width, cell + width, x > 0 ? cell - 1 : -1, x < width - 1 ? cell + 1 : -1]) {
        if (left.get(next) === scene) { left.delete(next); cells.push(next) }
      }
    }
    const middle = cells.sort((a, b) => a - b)[Math.floor(cells.length / 2)] ?? start
    doors.push({ x: middle % width, y: Math.floor(middle / width), scene })
  }
  return doors
}

/** 紧挨着门、能站人的那一格，就是门口。 */
export function doorstep(door: Tile, canStand: (tile: Tile) => boolean): Tile | null {
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
    const tile = TileSchema.safeParse({ x: door.x + dx, y: door.y + dy })
    if (tile.success && canStand(tile.data)) return tile.data
  }
  return null
}

/** 按画面大小排布名牌：先到先放，会压住别人的只留小点，放大地图后再显出来。 */
export function doorLabels(grid: Doors, width: number, height: number): readonly DoorLabel[] {
  const taken: Box[] = []
  return doorsOf(grid).map(({ x, y, scene }) => {
    const name = sceneName(scene)
    const fx = (x + 0.5) / grid.width, py = (y + 0.5) / grid.height * height
    const w = labelWidth(name), left = fx * width - fx * w
    const below = py < LABEL_HEIGHT + LABEL_GAP
    const top = below ? py + LABEL_GAP : py - LABEL_GAP - LABEL_HEIGHT
    const box = { left, top, right: left + w, bottom: top + LABEL_HEIGHT }
    const shown = !taken.some(other => box.left < other.right && other.left < box.right &&
      box.top < other.bottom && other.top < box.bottom)
    if (shown) taken.push(box)
    return { tile: TileSchema.parse({ x, y }), name, shown, below }
  })
}
