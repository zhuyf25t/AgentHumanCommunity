import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { describeArtFailure } from '../../../../platform/art/describeArtFailure'
import type { Event } from '../../../../apis/realtime/objects/Event'
import type { GameRules } from '../../../../apis/world/objects/GameRules'
import type { SceneArt } from '../../objects/map/SceneArt'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'
import { mountWorldCanvas } from './canvas/mountWorldCanvas'
import type { WorldCanvas } from './objects/WorldCanvas'
import type { WorldFrame } from './objects/WorldFrame'

export function useWorldCanvas(
  host: RefObject<HTMLDivElement | null>, canvas: RefObject<WorldCanvas | null>,
  grid: TerrainGrid | null, art: SceneArt | null, frame: WorldFrame | null
): { ready: boolean; error: string | null; retry: () => void } {
  const [retryCount, setRetryCount] = useState(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef({ grid, art, frame })
  const accountId = frame?.self.accountId
  const enabled = !!(grid && art && frame && grid.scene === art.scene && grid.release === art.release)
  const retry = useCallback(() => setRetryCount(n => n + 1), [])

  useLayoutEffect(() => {
    latest.current = { grid, art, frame }
  }, [grid, art, frame])

  useLayoutEffect(() => {
    setReady(false)
    setError(null)
    const element = host.current
    const initial = latest.current
    if (!enabled || !element || !initial.grid || !initial.art) return
    const batch = new AbortController()
    const { signal } = batch
    let mounted: WorldCanvas | null = null
    const fail = (reason: string) => {
      if (signal.aborted) return
      setError(reason)
      setReady(false)
      if (canvas.current === mounted) canvas.current = null
      mounted?.destroy()
    }
    void mountWorldCanvas(element, initial.grid, initial.art, signal, fail).then(instance => {
      const next = latest.current
      if (signal.aborted || !next.grid || !next.art || !next.frame) {
        instance.destroy()
        return
      }
      mounted = instance
      canvas.current = instance
      if (next.art !== initial.art) instance.setArt(next.art, next.grid)
      instance.update(next.frame)
      setReady(true)
    }).catch((cause: unknown) => fail(describeArtFailure(cause, '地图绘制失败，请重试')))
    return () => {
      batch.abort()
      if (canvas.current === mounted) canvas.current = null
      mounted?.destroy()
    }
  }, [host, canvas, enabled, grid?.cells, grid?.portals, grid?.scene, accountId, retryCount])

  useLayoutEffect(() => {
    if (enabled && art && grid) canvas.current?.setArt(art, grid)
  }, [enabled, canvas, grid, art])
  useLayoutEffect(() => {
    if (enabled && frame) canvas.current?.update(frame)
  }, [enabled, canvas, frame])

  return { ready: enabled && ready, error, retry }
}

export function playWorldEffect(canvas: WorldCanvas | null, event: Event, rules: GameRules | null): void {
  if (!canvas) return
  if (event.kind === 'World' && event.event.kind === 'Repelled' && rules) {
    canvas.hit(event.event.target, rules.repelDamage)
  }
  if (event.kind === 'Chat' && event.event.kind === 'Posted') {
    const { author, body } = event.event.message
    if (author.kind === 'Player') canvas.say(author.id, body, author.via === 'Agent')
  }
}
