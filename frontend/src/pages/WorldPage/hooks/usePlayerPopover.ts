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
      const right = x + 40 + width + 12 <= bounds.width
      const beside = right || x - 40 - width >= 12
      const desiredX = right ? x + 40 : beside ? x - 40 - width : x - width / 2
      // 手机上左右都放不下，就放到人的下面；下面也不够再放上面。
      const below = y + 44 + height + 12 <= bounds.height
      const desiredY = beside ? y - 40 : below || y - 60 - height < 12 ? y + 44 : y - 60 - height
      element.style.left = Math.max(12, Math.min(desiredX, bounds.width - width - 12)) + 'px'
      element.style.top = Math.max(12, Math.min(desiredY, bounds.height - height - 12)) + 'px'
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
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      // 写到一半时，这一下只放下输入框，别把写好的字连名片一起关掉。
      if (event.target instanceof HTMLTextAreaElement && event.target.value && box.current?.contains(event.target)) {
        event.target.blur()
        return
      }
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
