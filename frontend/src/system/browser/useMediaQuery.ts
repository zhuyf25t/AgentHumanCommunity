import { useCallback, useSyncExternalStore } from 'react'

// 放得下地图与聊天并排。手机横过来虽宽却太矮，聊天仍盖在地图上。与 styles.css 的 dock-over 互补。
export const WIDE = '(min-width: 768px) and (min-height: 480.02px), (min-width: 1000px)'
export const PHONE = '(max-width: 639.98px)'
// 社交主页放得下列表与会话两栏，与 ChatDock 里的 md 断点一致。
export const COLUMNS = '(min-width: 768px)'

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
