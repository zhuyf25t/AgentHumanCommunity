import { z } from 'zod/v3'
import { TileSchema } from '../../../../../apis/world/objects/Tile'
import { assetImage, assetText } from '../../../../../platform/art/resources'
import { parseStrictJson } from '../../../../../platform/http/parseStrictJson'
import { loadInscriptions } from '../../../functions/map/inscriptions'
import { tileIndex } from '../../../functions/map/terrain'
import type { CameraView } from '../../../objects/map/CameraView'
import type { SceneArt } from '../../../objects/map/SceneArt'
import type { TerrainGrid } from '../../../objects/map/TerrainGrid'

const inspectSchema = z.array(z.object({
  tile: TileSchema,
  text: z.string().refine(text => text.trim().length > 0 && Array.from(text).length <= 80 &&
    !/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(text))
}).strict())

export async function loadSceneArt(grid: TerrainGrid, signal: AbortSignal): Promise<SceneArt> {
  signal.throwIfAborted()
  const { release, scene } = grid
  const batch = new AbortController()
  const loading = AbortSignal.any([batch.signal, signal])
  try {
    const [ground, foreground, source, inscribe] = await Promise.all([
      assetImage(release, { kind: 'scenes', scene, file: 'ground.png' }, loading),
      assetImage(release, { kind: 'scenes', scene, file: 'foreground.png' }, loading),
      assetText(release, { kind: 'scenes', scene, file: 'inspect.json' }, loading),
      loadInscriptions(grid.zoneId, scene)
    ])
    signal.throwIfAborted()
    for (const image of [ground, foreground]) {
      if (image.naturalWidth !== grid.width * grid.tileSizePx ||
          image.naturalHeight !== grid.height * grid.tileSizePx) throw new Error('场景图片与地图尺寸不符')
    }
    const points = inspectSchema.safeParse(parseStrictJson(source))
    if (!points.success) throw new Error('地图查看点格式错误')
    const inspect = new Map<number, string>()
    for (const point of points.data) {
      const i = tileIndex(grid, point.tile)
      if (i < 0 || inspect.has(i) || grid.portals.has(i)) throw new Error('查看点越界、重复或与入口重叠')
      inspect.set(i, inscribe(point.text))
    }
    return Object.freeze({ release, scene, ground, foreground, inspect })
  } finally {
    batch.abort()
  }
}

export function paintTerrain(
  ctx: CanvasRenderingContext2D, art: SceneArt, view: CameraView, layer: 'ground' | 'foreground'
): void {
  const image = art[layer]
  const { originX, originY, bufferWidth, bufferHeight } = view
  const x = Math.max(0, originX)
  const y = Math.max(0, originY)
  const width = Math.min(image.naturalWidth, originX + bufferWidth) - x
  const height = Math.min(image.naturalHeight, originY + bufferHeight) - y
  if (width > 0 && height > 0)
    ctx.drawImage(image, x, y, width, height, x - originX, y - originY, width, height)
}
