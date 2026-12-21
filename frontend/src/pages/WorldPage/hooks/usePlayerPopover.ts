import { useEffect, useLayoutEffect, useRef } from 'react'
import { swallowDismissClick } from '../functions/control/swallowDismissClick'

export function usePlayerPopover(at: { x: number; y: number }, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = box.current
    const parent = element?.parentElement
    if (!element || !parent) return
    const position = () => {
      const { width, height } = element.getBoundingClientRect()
      const bounds = parent.getBoundingClientRect()
      const x = at.x - bounds.left
      const y = at.y - bounds.top
      const desiredX = x + 16 + width + 12 <= bounds.width ? x + 16 : x - 16 - width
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
