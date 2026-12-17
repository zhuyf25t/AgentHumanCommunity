import { useSyncExternalStore } from 'react'
import type { ReleaseId } from '../../../apis/system/objects/ReleaseId'
import { WorldInfoSchema, type WorldInfo } from '../../../apis/world/objects/apiTypes/campus/WorldInfo'
import { readAssets, refreshAssets, registerAssetScenes } from '../../../platform/art/resources'
import type { Resource } from '../../../platform/async/Resource'
import type { Outcome } from '../../../platform/http/Outcome'
import { invalidResponse } from '../../../platform/http/decodeJson'

const listeners = new Set<() => void>()
let state: Resource<WorldInfo> = { kind: 'idle' }
let pending: { release: ReleaseId | undefined } | null = null
let mismatch: ReleaseId | null = null

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

function publish(next: Resource<WorldInfo>) {
  state = Object.freeze(next)
  for (const notify of listeners) notify()
}

export function useWorldInfoState(): Resource<WorldInfo> {
  return useSyncExternalStore(subscribe, () => state)
}

export function useWorldInfo(): WorldInfo | null {
  return useSyncExternalStore(subscribe, getWorldInfoSnap)
}

export function getWorldInfoSnap(): WorldInfo | null {
  return state.kind === 'ready' ? state.data : null
}

function accept(info: WorldInfo, release: ReleaseId | undefined) {
  const parsed = WorldInfoSchema.safeParse(info)
  const active = readAssets()?.release
  if (!parsed.success || (release && release !== info.release) || (active && active !== info.release)) {
    if (state.kind !== 'ready') publish({ kind: 'failed', failure: invalidResponse() })
    // 同一份冲突的响应仅触发一次立刻复核，避免刷新订阅递归请求。
    if (parsed.success && mismatch !== info.release) {
      mismatch = info.release
      void refreshAssets().catch(() => undefined)
    }
    return
  }
  mismatch = null
  const data = parsed.data
  for (const map of data.maps) Object.freeze(map)
  Object.freeze(data.rules)
  Object.freeze(data)
  registerAssetScenes(data)
  publish({ kind: 'ready', data })
}

export function setWorldInfo(info: WorldInfo): void {
  pending = null
  accept(info, undefined)
}

export function retryWorldInfo(): void {
  if (state.kind === 'failed') {
    mismatch = null
    publish({ kind: 'idle' })
  }
}

export function beginWorldInfo(
  release: ReleaseId | undefined = readAssets()?.release
): ((result: Outcome<WorldInfo>) => void) | null {
  if (pending && (release === undefined || pending.release === release)) return null
  if (state.kind === 'ready' && (!release || state.data.release === release)) {
    pending = null
    return null
  }
  const token = { release }
  pending = token
  if (state.kind !== 'ready') publish({ kind: 'loading' })
  return result => {
    if (pending !== token) return
    pending = null
    if (result.kind === 'succeeded') accept(result.result, release)
    else if (state.kind !== 'ready') publish(result)
  }
}
