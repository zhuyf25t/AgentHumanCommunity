import { useLayoutEffect, useRef } from 'react'

// 两个角上的面板高度会变：名片多出冷却、HP，地图多出人群提示。把下沿写进世界区域，面板下方的提示据此让位。
export function usePanelFoot(name: '--card-foot' | '--map-foot', key?: string) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = ref.current
    const region = panel?.parentElement
    if (!panel || !region || typeof ResizeObserver === 'undefined') return
    const measure = () => region.style.setProperty(name, panel.offsetTop + panel.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    return () => {
      observer.disconnect()
      region.style.removeProperty(name)
    }
  }, [name, key])
  return ref
}
