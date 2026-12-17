import { useCallback, useSyncExternalStore } from 'react'

export const WIDE = '(min-width: 768px)'
export const PHONE = '(max-width: 639.98px)'

const queries = new Map<string, MediaQueryList>()

function media(query: string): MediaQueryList {
  const existing = queries.get(query)
  if (existing) return existing
  const created = window.matchMedia(query)
  queries.set(query, created)
  return created
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((notify: () => void) => {
    if (!window.matchMedia) return () => {}
    const list = media(query)
    list.addEventListener('change', notify)
    return () => list.removeEventListener('change', notify)
  }, [query])
  return useSyncExternalStore(subscribe, () => !!window.matchMedia && media(query).matches, () => false)
}

export function isPhone(): boolean {
  return !!window.matchMedia && media(PHONE).matches
}
