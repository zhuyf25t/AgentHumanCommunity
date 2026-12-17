import { useLayoutEffect, useRef } from 'react'

// 让浏览器在地图内部约束焦点，并使背景世界和聊天不可操作。
export function useMapDialog() {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const previous = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return ref
}
