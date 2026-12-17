import { z } from 'zod/v3'
import { SkinIdSchema, type SkinId } from '../../apis/profile/objects/skins/SkinId'
import type { ReleaseId } from '../../apis/system/objects/ReleaseId'
import type { Facing } from '../../apis/world/objects/movement/Facing'
import { parseStrictJson } from '../http/parseStrictJson'
import { assetImage, assetText, isPreviewAssets, readAssets, subscribeAssets } from './resources'
import type { SpriteAtlas } from './objects/SpriteAtlas'

const displayName = z.string().min(1).refine(value => value.trim() === value &&
  !/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value))
const skin = z.object({
  id: SkinIdSchema,
  name: displayName,
  row: z.number().int().nonnegative().safe(),
  access: z.enum(['public', 'restricted', 'retired'])
}).strict()
const manifest = z.object({
  size: z.literal(16),
  defaultSkin: SkinIdSchema.refine(id => id === 'default'),
  directions: z.tuple([z.literal('S'), z.literal('E'), z.literal('N'), z.literal('W')]),
  steps: z.tuple([z.literal(0), z.literal(1), z.literal(2)]),
  series: z.array(z.object({
    id: SkinIdSchema, name: displayName, skins: z.array(skin).min(1)
  }).strict()).min(1)
}).strict()

async function decode(release: ReleaseId): Promise<SpriteAtlas> {
  const batch = new AbortController()
  try {
    const [source, image] = await Promise.all([
      assetText(release, { kind: 'characters', file: 'characters.json' }, batch.signal),
      assetImage(release, { kind: 'characters', file: 'characters.png' }, batch.signal)
    ])
    const parsed = manifest.safeParse(parseStrictJson(source))
    if (!parsed.success) throw new Error('角色清单格式错误')
    const { defaultSkin, series } = parsed.data
    const rows = new Map<SkinId, { row: number; name: string; series: string }>()
    const occupied = new Set<number>()
    if (new Set(series.map(group => group.id)).size !== series.length) throw new Error('角色系列重复')
    for (const group of series) {
      for (const { id, row, name, access } of group.skins) {
        if (rows.has(id) || occupied.has(row)) throw new Error('角色编号或图集行号重复')
        if (id === defaultSkin && access !== 'public') throw new Error('默认形象必须公开')
        rows.set(id, Object.freeze({ row, name, series: group.name }))
        occupied.add(row)
      }
    }
    if (!rows.has(defaultSkin) || [...occupied].some(row => row >= rows.size)) {
      throw new Error('角色清单缺少默认形象或行号不连续')
    }
    if (image.naturalWidth !== 192 || image.naturalHeight !== 16 * rows.size) {
      throw new Error('角色图集尺寸与清单不匹配')
    }
    return Object.freeze({ release, image, defaultSkinId: defaultSkin, rows })
  } finally {
    batch.abort()
  }
}

let atlas: SpriteAtlas | null = null
const inFlight = new Map<ReleaseId, Promise<SpriteAtlas>>()
const listeners = new Set<() => void>()
let unsubscribe: (() => void) | undefined
let request = 0
let retry: number | undefined

function wants(release: ReleaseId, sequence: number): boolean {
  return sequence === request && listeners.size > 0 && readAssets()?.release === release
}

export function loadSpriteAtlas(release: ReleaseId): Promise<SpriteAtlas> {
  if (atlas?.release === release) return Promise.resolve(atlas)
  let task = inFlight.get(release)
  if (!task) {
    task = decode(release).finally(() => { inFlight.delete(release) })
    inFlight.set(release, task)
  }
  if (listeners.size && readAssets()?.release === release) {
    const sequence = ++request
    window.clearTimeout(retry)
    retry = undefined
    void task.then(next => {
      if (!wants(release, sequence)) return
      atlas = next
      for (const notify of listeners) notify()
    }, () => {
      if (isPreviewAssets() || !wants(release, sequence)) return
      retry = window.setTimeout(() => {
        retry = undefined
        if (wants(release, sequence)) void loadSpriteAtlas(release)
      }, 30_000)
    })
  }
  return task
}

export function readSpriteAtlas(): SpriteAtlas | null { return atlas }

export function subscribeSpriteAtlas(fn: () => void): () => void {
  const listener = () => fn()
  listeners.add(listener)
  if (listeners.size === 1) {
    let target: ReleaseId | undefined
    function check() {
      const release = readAssets()?.release
      if (!release || release === target) return
      target = release
      request++
      window.clearTimeout(retry)
      retry = undefined
      void loadSpriteAtlas(release)
    }
    unsubscribe = subscribeAssets(check)
    check()
  }
  return () => {
    if (!listeners.delete(listener) || listeners.size > 0) return
    unsubscribe?.()
    unsubscribe = undefined
    request++
    window.clearTimeout(retry)
    retry = undefined
  }
}

export function skinName(atlas: SpriteAtlas, id: SkinId): string {
  return atlas.rows.get(id)?.name ?? id
}

const facingOrder: Record<Facing, number> = { S: 0, E: 1, N: 2, W: 3 }

export function spriteFrame(
  atlas: SpriteAtlas, skinId: SkinId, facing: Facing, step: 0 | 1 | 2
): { x: number; y: number; width: number; height: number } {
  const entry = atlas.rows.get(skinId) ?? atlas.rows.get(atlas.defaultSkinId)
  if (!entry) throw new Error('图集缺少默认形象')
  return { x: (facingOrder[facing] * 3 + step) * 16, y: entry.row * 16, width: 16, height: 16 }
}
