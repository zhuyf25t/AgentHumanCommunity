import { useEffect, useRef } from 'react'
import { editing } from '@/pages/WorldPage/functions/control/worldKeys'

/** 按 E 看身边的东西。只管查看，不经过走路的按键处理。 */
export function useLookKey(enabled: boolean, onLook: () => void) {
  const latest = useRef(onLook)
  useEffect(() => { latest.current = onLook })
  useEffect(() => {
    if (!enabled) return
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'KeyE' || event.defaultPrevented || event.isComposing || event.repeat ||
          event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
          editing(event.target) || document.querySelector('dialog[open]')) return
      event.preventDefault()
      latest.current()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [enabled])
}
