import { useEffect, useState, useSyncExternalStore } from 'react'
import { z } from 'zod/v3'
import type { ReleaseId } from '@/apis/system/objects/ReleaseId'
import { ZoneIdSchema } from '@/apis/world/objects/campus/ZoneId'
import { assetImage, assetText, readAssets, refreshAssets, subscribeAssets } from '@/platform/art/resources'
import { parseStrictJson } from '@/platform/http/parseStrictJson'

const pixel = z.number().int().safe().nonnegative()
const point = z.object({ x: pixel, y: pixel }).strict()
const region = z.object({ zoneId: ZoneIdSchema, polygon: z.array(point).min(3).readonly() }).strict()

// 发布工具负责自交和重叠检查。浏览器在画图前复核版本、大小、编号和像素范围。
export const RegionsSchema = z.object({
  width: pixel.positive(),
  height: pixel.positive(),
  regions: z.array(region).readonly()
}).strict().refine(({ width, height, regions }) =>
  new Set(regions.map(item => item.zoneId)).size === regions.length &&
  regions.every(item => item.polygon.every(p => p.x < width && p.y < height)))

export type AtlasArt = z.output<typeof RegionsSchema> & {
  image: HTMLImageElement
  release: ReleaseId
}
type Picture =
  | { kind: 'loading' }
  | { kind: 'failed'; release: ReleaseId }
  | { kind: 'ready'; data: AtlasArt }

export async function loadAtlasArt(release: ReleaseId, signal: AbortSignal): Promise<AtlasArt> {
  const [image, json] = await Promise.all([
    assetImage(release, { kind: 'atlas', file: 'campus.png' }, signal),
    assetText(release, { kind: 'atlas', file: 'regions.json' }, signal)
  ])
  const atlas = RegionsSchema.parse(parseStrictJson(json))
  if (image.naturalWidth !== atlas.width || image.naturalHeight !== atlas.height) {
    throw new Error('总图和轮廓的尺寸不一致')
  }
  return { ...atlas, image, release }
}

export function useAtlasArt() {
  const release = useSyncExternalStore(subscribeAssets, readAssets)?.release
  const [attempt, retry] = useState(0)
  const [picture, setPicture] = useState<Picture>({ kind: 'loading' })
  useEffect(() => {
    if (!release) return
    const request = new AbortController()
    const current = () => !request.signal.aborted && readAssets()?.release === release
    setPicture({ kind: 'loading' })
    loadAtlasArt(release, request.signal).then(data => {
      if (current()) setPicture({ kind: 'ready', data })
    }, () => {
      if (current()) setPicture({ kind: 'failed', release })
    })
    return () => request.abort()
  }, [release, attempt])

  function reload() {
    if (!release) void refreshAssets().catch(() => undefined)
    else retry(previous => previous + 1)
  }
  return {
    data: picture.kind === 'ready' && picture.data.release === release ? picture.data : null,
    failed: picture.kind === 'failed' && picture.release === release,
    reload
  }
}
