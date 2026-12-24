import { useLayoutEffect, useMemo, useRef, type PointerEvent } from 'react'
import type { ZoneId } from '@/objects/world/ZoneId'
import type { AtlasArt } from './hooks/atlasArt'
import { zoneSpot } from './functions/atlasLayout'
import { useElementSize } from './hooks/useElementSize'

type Point = { readonly x: number; readonly y: number }

// 可以逛的总图。整图时点哪里就走近哪里；走近后拖动、滚动或用方向键四处看。
// 位置一律用占底图宽高的比例，窗口变化或切换远近时，看着的地方不跑。
export function AtlasStroll({ data, near, here, approach, className = '' }: {
  data: AtlasArt
  near: boolean
  here: ZoneId | null
  approach: () => void
  className?: string
}) {
  const { ref, size } = useElementSize<HTMLDivElement>()
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const home = data.regions.find(region => region.zoneId === here)
  const spot = useMemo(() => home && zoneSpot(home.polygon, data), [home, data])
  const center = useRef<Point>(spot ? { x: (spot.left + spot.right) / 2, y: (spot.top + spot.bottom) / 2 } : { x: 0.45, y: 0.41 })
  const fit = Math.min(size.width, size.height * data.width / data.height)
  const cover = Math.max(size.width, size.height * data.width / data.height)
  const width = near ? Math.max(cover, Math.min(data.width, size.width * 2.6)) : fit
  useLayoutEffect(() => {
    canvas.current?.getContext('2d')?.drawImage(data.image, 0, 0, data.width, data.height)
  }, [data])
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !near) return
    element.scrollLeft = center.current.x * element.scrollWidth - element.clientWidth / 2
    element.scrollTop = center.current.y * element.scrollHeight - element.clientHeight / 2
  }, [ref, near, width, size.height])

  function remember() {
    const element = ref.current
    if (!element || !near || !element.scrollWidth || !element.scrollHeight) return
    center.current = {
      x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth,
      y: (element.scrollTop + element.clientHeight / 2) / element.scrollHeight
    }
  }
  function grab(event: PointerEvent<HTMLDivElement>) {
    if (!near || event.pointerType !== 'mouse' || event.button !== 0) return
    const { scrollLeft: left, scrollTop: top } = event.currentTarget
    drag.current = { x: event.clientX, y: event.clientY, left, top }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function pull(event: PointerEvent<HTMLDivElement>) {
    const from = drag.current
    if (!from) return
    event.currentTarget.scrollLeft = from.left + from.x - event.clientX
    event.currentTarget.scrollTop = from.top + from.y - event.clientY
  }
  function drop() { drag.current = null }

  return <div ref={ref} tabIndex={0} role="group" aria-label={near ? '校园图，方向键可以移动' : '校园图'} data-testid="atlas-stroll" data-near={near}
    onScroll={remember} onPointerDown={grab} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} onLostPointerCapture={drop}
    className={'grid overflow-auto overscroll-contain [scrollbar-width:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold '
      + (near ? 'cursor-grab active:cursor-grabbing ' : 'place-items-center cursor-zoom-in ') + className}>
    <div className="relative shrink-0" style={{ width, height: width * data.height / data.width }}
      onClick={event => {
        if (near) return
        const box = event.currentTarget.getBoundingClientRect()
        center.current = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
        approach()
      }}>
      <canvas ref={canvas} data-testid="atlas-picture" width={data.width} height={data.height}
        aria-label="校园总图" className="absolute inset-0 size-full" />
      {home && spot && <>
        <svg aria-hidden="true" viewBox={'0 0 ' + data.width + ' ' + data.height} className="pointer-events-none absolute inset-0 size-full">
          <polygon points={home.polygon.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke"
            className="fill-gold/15 stroke-human stroke-[3]" />
        </svg>
        <span data-testid="atlas-here" style={{ left: spot.pin.x * 100 + '%', top: spot.pin.y * 100 + '%' }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-2 border-edge bg-human px-1.5 text-xs leading-5 font-bold whitespace-nowrap text-on-human">你在这一片</span>
      </>}
    </div>
  </div>
}
