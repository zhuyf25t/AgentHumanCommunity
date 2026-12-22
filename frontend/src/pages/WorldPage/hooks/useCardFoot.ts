import { useLayoutEffect, useRef } from 'react'

// 名片卡的高度随冷却、HP 等内容变化。把它的下沿写进世界区域的 --card-foot，卡片下方的提示据此让位。
export function useCardFoot(account: string | undefined) {
  const card = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = card.current
    const region = panel?.parentElement
    if (!panel || !region || typeof ResizeObserver === 'undefined') return
    const measure = () => region.style.setProperty('--card-foot', panel.offsetTop + panel.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    return () => {
      observer.disconnect()
      region.style.removeProperty('--card-foot')
    }
  }, [account])
  return card
}
