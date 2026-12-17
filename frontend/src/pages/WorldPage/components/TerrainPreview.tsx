import { memo, useLayoutEffect, useRef } from 'react'
import type { SceneArt } from '../objects/map/SceneArt'
import type { TerrainGrid } from '../objects/map/TerrainGrid'
import { paintMinimap } from './MinimapCorner/paintMinimap'

export const TerrainPreview = memo(function TerrainPreview({ grid, art, testId }: {
  grid: TerrainGrid
  art: SceneArt
  testId?: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (canvas.current) paintMinimap(canvas.current, grid, art)
  }, [grid, art])
  return <canvas ref={canvas} data-testid={testId} aria-hidden="true"
    className="pointer-events-none absolute inset-0 h-full w-full [image-rendering:pixelated]" />
})
