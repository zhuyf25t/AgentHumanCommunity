import { useEffect, useLayoutEffect, useRef } from 'react'
import { swallowDismissClick } from '../functions/control/swallowDismissClick'

export function usePlayerPopover(at: { x: number; y: number }, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = box.current
    const parent = element?.parentElement
    if (!element || !parent) return
    const position = () => {
      // 大屏上名片整体放大，left/top 要按放大前的尺寸写。
      const zoom = Number(getComputedStyle(element).zoom) || 1
      const box = element.getBoundingClientRect()
      const outer = parent.getBoundingClientRect()
      const width = box.width / zoom
      const height = box.height / zoom
      const bounds = { width: outer.width / zoom, height: outer.height / zoom }
      const x = (at.x - outer.left) / zoom
      const y = (at.y - outer.top) / zoom
      // 离点中的地方远一点，别压住那个人。
      const desiredX = x + 40 + width + 12 <= bounds.width ? x + 40 : x - 40 - width
      element.style.left = Math.max(12, Math.min(desiredX, bounds.width - width - 12)) + 'px'
      element.style.top = Math.max(12, Math.min(y - 40, bounds.height - height - 12)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(element)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [at.x, at.y])

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (!box.current || !(event.target instanceof Node) || box.current.contains(event.target)) return
      onClose()
      swallowDismissClick(event)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [onClose])
  return box
}
