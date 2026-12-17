import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { MapMeta } from '../../../../apis/world/objects/campus/MapMeta'
import type { Tile } from '../../../../apis/world/objects/Tile'
import { isPhone } from '../../../../platform/browser/useMediaQuery'
import { fractionToTile, nextZoom, tileToFraction } from '../../functions/map/mapProjection'
import { anchorScroll, geometry } from './mapGeometry'

type Anchor = { fx: number; fy: number; x: number; y: number }
type Gesture = { id: number; x: number; y: number; left: number; top: number; moved: boolean }

export function useMapViewport(
  map: MapMeta, zoom: number, zoomTo: (value: number) => void,
  you: Tile | null, select: (tile: Tile) => void
) {
  const viewport = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [dragging, setDragging] = useState(false)
  const anchor = useRef<Anchor | null>(null)
  const firstView = useRef(true)

  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const place = useCallback((point: Anchor) => {
    const el = viewport.current
    if (!el) return
    const g = geometry(map, size.width, size.height, zoom)
    el.scrollLeft = anchorScroll(point.fx, point.x, g.width, g.left, map.width)
    el.scrollTop = anchorScroll(point.fy, point.y, g.height, g.top, map.height)
  }, [map, size, zoom])

  const zoomAt = useCallback((delta: number, x: number, y: number) => {
    const el = viewport.current
    const next = nextZoom(zoom, delta)
    if (!el || next === zoom || !size.width || !size.height) return
    const g = geometry(map, size.width, size.height, zoom)
    anchor.current = { x, y, fx: (el.scrollLeft + x - g.left) / g.width, fy: (el.scrollTop + y - g.top) / g.height }
    zoomTo(next)
  }, [map, size, zoom, zoomTo])

  const centerOn = useCallback((tile: Tile) => {
    const point = { ...tileToFraction(tile, map), x: size.width / 2, y: size.height / 2 }
    if (zoom >= 3) place(point)
    else {
      anchor.current = point
      zoomTo(3)
    }
  }, [map, size, zoom, place, zoomTo])

  useLayoutEffect(() => {
    if (anchor.current) {
      place(anchor.current)
      anchor.current = null
    }
  }, [place])

  useLayoutEffect(() => {
    if (!firstView.current || !size.width || !size.height || !you) return
    firstView.current = false
    if (isPhone()) centerOn(you)
  }, [size, you, centerOn])

  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        el.scrollLeft += event.deltaX
        el.scrollTop += event.deltaY
        return
      }
      const rect = el.getBoundingClientRect()
      zoomAt(event.deltaY, event.clientX - rect.left, event.clientY - rect.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoomAt])

  // 手势跨多帧。本人位置或余额更新不应取消进行中的拖动。
  const onSelect = useRef(select)
  useLayoutEffect(() => { onSelect.current = select }, [select])
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    let gesture: Gesture | null = null
    function release() {
      if (gesture && el?.hasPointerCapture(gesture.id)) el.releasePointerCapture(gesture.id)
      gesture = null
    }
    const down = (event: PointerEvent) => {
      if (gesture || !event.isPrimary || event.button !== 0 ||
          (event.target instanceof Element && event.target.closest('button'))) return
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }
      el.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      if (!gesture || gesture.id !== event.pointerId) return
      const dx = event.clientX - gesture.x
      const dy = event.clientY - gesture.y
      if (!gesture.moved && Math.hypot(dx, dy) < 4) return
      if (!gesture.moved) {
        gesture.moved = true
        setDragging(true)
      }
      el.scrollLeft = gesture.left - dx
      el.scrollTop = gesture.top - dy
    }
    const end = (event: PointerEvent) => {
      if (!gesture || gesture.id !== event.pointerId) return
      const tap = event.type === 'pointerup' && !gesture.moved &&
        Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 4
      release()
      setDragging(false)
      const rect = surface.current?.getBoundingClientRect()
      if (!tap || !rect || rect.width <= 0 || rect.height <= 0) return
      const fx = (event.clientX - rect.left) / rect.width
      const fy = (event.clientY - rect.top) / rect.height
      if (fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1) onSelect.current(fractionToTile(fx, fy, map))
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
    el.addEventListener('lostpointercapture', end)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      el.removeEventListener('lostpointercapture', end)
      release()
    }
  }, [map])

  const stepZoom = (direction: 'in' | 'out') =>
    zoomAt(direction === 'in' ? -1 : 1, size.width / 2, size.height / 2)
  return { viewport, surface, size, dragging, stepZoom, centerOn }
}
