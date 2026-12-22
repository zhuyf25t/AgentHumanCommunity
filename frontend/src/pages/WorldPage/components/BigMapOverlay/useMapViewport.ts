import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { MapMeta } from '../../../../apis/world/objects/campus/MapMeta'
import type { Tile } from '../../../../apis/world/objects/Tile'
import { isPhone } from '../../../../platform/browser/useMediaQuery'
import { fractionToTile, nextZoom, tileToFraction } from '../../functions/map/mapProjection'
import { anchorScroll, geometry } from './mapGeometry'

type Anchor = { fx: number; fy: number; x: number; y: number }
type Pinch = { gap: number; zoom: number; fx: number; fy: number }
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
  const latest = useRef({ size, zoom })
  useLayoutEffect(() => { latest.current = { size, zoom } })

  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    const measure = () => {
      const { size: old, zoom } = latest.current
      const next = { width: el.clientWidth, height: el.clientHeight }
      if (old.width && old.height && (old.width !== next.width || old.height !== next.height)) {
        // 转屏或改窗口大小时，原来看着的地方仍留在正中。
        const g = geometry(map, old.width, old.height, zoom)
        anchor.current = {
          fx: (el.scrollLeft + old.width / 2 - g.left) / g.width, fy: (el.scrollTop + old.height / 2 - g.top) / g.height,
          x: next.width / 2, y: next.height / 2
        }
      }
      setSize(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [map])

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
  const onPinch = useRef<(point: Anchor, next: number) => void>(() => undefined)
  useLayoutEffect(() => {
    onPinch.current = (point, next) => {
      if (next === zoom) { place(point); return }
      anchor.current = point
      zoomTo(next)
    }
  }, [zoom, place, zoomTo])
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    let gesture: Gesture | null = null
    let pinch: Pinch | null = null
    const fingers = new Map<number, { x: number; y: number }>()
    // 两指之间的距离，以及它们中点在视口里的位置。
    function span(el: HTMLElement) {
      const [a, b] = [...fingers.values()]
      if (!a || !b) return null
      const box = el.getBoundingClientRect()
      return { gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top }
    }
    function release() {
      if (gesture && el?.hasPointerCapture(gesture.id)) el.releasePointerCapture(gesture.id)
      gesture = null
    }
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        if (fingers.size < 2) fingers.set(event.pointerId, { x: event.clientX, y: event.clientY })
        const two = !pinch && fingers.size === 2 ? span(el) : null
        if (two) {
          const { size, zoom } = latest.current
          const g = geometry(map, size.width, size.height, zoom)
          pinch = { gap: two.gap, zoom, fx: (el.scrollLeft + two.x - g.left) / g.width, fy: (el.scrollTop + two.y - g.top) / g.height }
          // 并指之后这一轮不再算点选或单指拖动。
          release()
          setDragging(false)
          return
        }
      }
      if (gesture || !event.isPrimary || event.button !== 0 ||
          (event.target instanceof Element && event.target.closest('button'))) return
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }
      el.setPointerCapture(event.pointerId)
    }
    const move = (event: PointerEvent) => {
      if (fingers.has(event.pointerId)) fingers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (pinch) {
        const two = span(el)
        if (two) onPinch.current({ fx: pinch.fx, fy: pinch.fy, x: two.x, y: two.y },
          Math.max(1, Math.min(6, pinch.zoom * two.gap / pinch.gap)))
        return
      }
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
      // 释放捕获也会触发 lostpointercapture，此时手指还在屏上。
      if (event.type !== 'lostpointercapture') {
        fingers.delete(event.pointerId)
        if (pinch && fingers.size < 2) pinch = null
      }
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
