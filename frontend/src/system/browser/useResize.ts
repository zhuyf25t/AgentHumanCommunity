import { useEffect, useRef, type RefObject } from 'react'

/** 元素自身大小变了就告诉一声，例如软键盘弹出把列表压矮。 */
export function useResize(element: RefObject<HTMLElement | null>, onResize: (node: HTMLElement) => void, active = true) {
  const latest = useRef(onResize)
  useEffect(() => { latest.current = onResize })
  useEffect(() => {
    const node = element.current
    if (!active || !node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => latest.current(node))
    observer.observe(node)
    return () => observer.disconnect()
  }, [element, active])
}
