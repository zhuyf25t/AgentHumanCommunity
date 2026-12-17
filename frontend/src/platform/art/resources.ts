import { z } from 'zod/v3'
import { ReleaseIdSchema, type ReleaseId } from '../../apis/system/objects/ReleaseId'
import { ArtIndexSchema, type ArtIndex } from '../../apis/system/objects/apiTypes/ArtIndex'
import type { WorldInfo } from '../../apis/world/objects/apiTypes/campus/WorldInfo'
import { SceneIdSchema, type SceneId } from '../../apis/world/objects/campus/SceneId'
import { parseStrictJson } from '../http/parseStrictJson'

export type ActiveAssets = Readonly<ArtIndex>

const pathSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('atlas'), file: z.enum(['campus.png', 'regions.json']) }).strict(),
  z.object({ kind: z.literal('characters'), file: z.enum(['characters.json', 'characters.png']) }).strict(),
  z.object({
    kind: z.literal('scenes'), scene: SceneIdSchema,
    file: z.enum(['map.tmj', 'portals.json', 'ground.png', 'foreground.png', 'inspect.json'])
  }).strict()
])
export type AssetPath = z.output<typeof pathSchema>

let current: ActiveAssets | null = null
let scenes: { release: ReleaseId; ids: ReadonlySet<SceneId> } | null = null
const subscribers = new Set<(next: ActiveAssets) => void>()
let timer: number | undefined
let pending: Promise<ActiveAssets> | null = null
let recheck = false
let epoch = 0
let preview = false

function root(): string {
  return isPreviewAssets() ? '/__dev-assets' : '/assets'
}

export function isPreviewAssets(): boolean { return import.meta.env.DEV && preview }

// 预览使用本地公开投影。切换时使另一来源的在途索引失效。
export function setPreviewAssets(enabled: boolean): void {
  if (!import.meta.env.DEV || preview === enabled) return
  preview = enabled
  epoch++
  current = null
  scenes = null
  pending = null
  recheck = false
  stopChecking()
  const generation = epoch
  if (subscribers.size) queueMicrotask(() => {
    if (epoch === generation && subscribers.size) startChecking()
  })
}

// 仅在世界信息被接受后登记。公开索引本身只有发行号。
export function registerAssetScenes(info: WorldInfo): void {
  scenes = { release: info.release, ids: new Set(info.maps.map(map => map.scene)) }
}

export function readAssets(): ActiveAssets | null { return current }

async function readIndex(generation: number): Promise<ActiveAssets> {
  const response = await fetch(root() + '/current.json', {
    cache: 'no-store', signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error('无法读取当前地图版本')
  const parsed = ArtIndexSchema.safeParse(parseStrictJson(await response.text()))
  if (!parsed.success) throw new Error('地图版本索引无效')
  if (generation !== epoch) throw new DOMException('订阅已结束', 'AbortError')
  // 包号相同时也通知。区的开关、重试和资源版本是相互独立的。
  if (current?.release !== parsed.data.release) current = Object.freeze(parsed.data)
  for (const fn of subscribers) fn(current)
  return current
}

export function refreshAssets(): Promise<ActiveAssets> {
  if (pending) {
    recheck = true
    return pending
  }
  const generation = epoch
  pending = readIndex(generation).finally(() => {
    if (generation !== epoch) return
    pending = null
    if (recheck) {
      recheck = false
      refreshInBackground()
    }
  })
  return pending
}

function refreshInBackground(): void {
  // 保留上一套完整快照，等待下一次激活、周期复查或手动刷新。
  void refreshAssets().catch(() => undefined)
}

function startChecking() {
  if (!preview) {
    window.addEventListener('focus', refreshInBackground)
    timer = window.setInterval(refreshInBackground, 30_000)
  }
  if (!pending) refreshInBackground()
}

function stopChecking() {
  window.removeEventListener('focus', refreshInBackground)
  window.clearInterval(timer)
}

export function subscribeAssets(fn: (next: ActiveAssets) => void): () => void {
  const listener = (next: ActiveAssets) => fn(next)
  subscribers.add(listener)
  if (subscribers.size === 1) startChecking()
  return () => {
    if (!subscribers.delete(listener) || subscribers.size) return
    stopChecking()
    epoch++
    pending = null
    recheck = false
  }
}

export function assetUrl(release: ReleaseId, path: AssetPath): string {
  const part = pathSchema.parse(path)
  const parts: string[] = [ReleaseIdSchema.parse(release), part.kind]
  if (part.kind === 'scenes') {
    if (scenes?.release !== release || !scenes.ids.has(part.scene)) throw new Error('此场景不在当前地图中')
    parts.push(part.scene)
  }
  return root() + '/' + [...parts, part.file].map(encodeURIComponent).join('/')
}

async function fetchAsset(release: ReleaseId, path: AssetPath, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(30_000)
  const response = await fetch(assetUrl(release, path), {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  })
  if (response.status === 410) {
    if (readAssets()?.release === release && !pending) refreshInBackground()
    throw new Error('地图资源已换版，请重试')
  }
  if (!response.ok) throw new Error('无法加载地图资源 ' + path.file)
  return response
}

export async function assetText(release: ReleaseId, path: AssetPath, signal?: AbortSignal): Promise<string> {
  const response = await fetchAsset(release, path, signal)
  return new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer())
}

export async function assetImage(release: ReleaseId, path: AssetPath, signal?: AbortSignal): Promise<HTMLImageElement> {
  const response = await fetchAsset(release, path, signal)
  const blob = await response.blob()
  signal?.throwIfAborted()
  const image = new Image()
  const source = URL.createObjectURL(blob)
  try {
    image.src = source
    await image.decode()
    signal?.throwIfAborted()
    return image
  } finally {
    URL.revokeObjectURL(source)
  }
}
