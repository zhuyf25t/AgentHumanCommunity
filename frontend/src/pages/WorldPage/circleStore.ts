import { useSyncExternalStore } from 'react'
import type { Circle } from '../../apis/social/objects/circles/Circle'
import type { Resource } from '../../platform/async/Resource'

const empty: readonly Circle[] = Object.freeze([])
const listeners = new Set<() => void>()
let state: Resource<readonly Circle[]> = { kind: 'idle' }

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => { listeners.delete(onChange) }
}

export function getNearbySnap(): readonly Circle[] {
  return state.kind === 'ready' ? state.data : empty
}

export function getNearbyState(): Resource<readonly Circle[]> {
  return state
}

export function useNearby(): readonly Circle[] {
  return useSyncExternalStore(subscribe, getNearbySnap)
}

export function useNearbyState(): Resource<readonly Circle[]> {
  return useSyncExternalStore(subscribe, getNearbyState)
}

export function setNearby(next: Resource<readonly Circle[]>): void {
  if (next === state) return
  state = next
  for (const notify of listeners) notify()
}
