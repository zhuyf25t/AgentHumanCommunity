import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { AccountId } from '@/apis/identity/objects/AccountId'
import type { AvatarView } from '@/apis/world/objects/avatars/AvatarView'
import type { Facing } from '@/apis/world/objects/movement/Facing'
import type { Tile } from '@/apis/world/objects/Tile'
import { avatarLook } from '@/pages/WorldPage/components/WorldViewport/functions/avatarLook'
import { visibleAvatars, visibleCircles } from '@/pages/WorldPage/components/WorldViewport/functions/visibleScene'
import type { WorldFrame } from '@/pages/WorldPage/components/WorldViewport/objects/WorldFrame'
import { interpolate, nextTile } from '@/pages/WorldPage/functions/control/pilot'
import { editing, worldKey } from '@/pages/WorldPage/functions/control/worldKeys'
import { tileCenter } from '@/pages/WorldPage/functions/map/camera'
import { canStand, tileIndex } from '@/pages/WorldPage/functions/map/terrain'
import { visibleTiles } from '@/pages/WorldPage/functions/map/vision'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import type { PreviewSample } from './PreviewSample'
import { previewRules as rules } from './previewRules'

const stepMs = 1000 / rules.walkSpeedTilesPerSec

export type PreviewInput = {
  press: (key: string, direction: Facing) => void
  release: (key: string) => void
}

function previewStop(
  grid: TerrainGrid, avatar: AvatarView, lastFree: Tile, takenByOthers: ReadonlySet<number>
): AvatarView {
  return canStand(grid, avatar.tile) && !takenByOthers.has(tileIndex(grid, avatar.tile))
    ? avatar : { ...avatar, tile: lastFree }
}

function previewStep(
  grid: TerrainGrid, avatar: AvatarView, direction: Facing, lastFree: Tile,
  takenByOthers: ReadonlySet<number>
): { avatar: AvatarView; lastFree: Tile } {
  const target = nextTile(avatar.tile, direction)
  const turned = { ...avatar, facing: direction }
  if (!canStand(grid, target)) {
    const stopped = previewStop(grid, turned, lastFree, takenByOthers)
    return { avatar: stopped, lastFree: stopped.tile }
  }
  return {
    avatar: { ...turned, tile: target },
    lastFree: takenByOthers.has(tileIndex(grid, target)) ? lastFree : target
  }
}

function start(grid: TerrainGrid, sample: PreviewSample) {
  return { grid, sample, self: sample.self, lastFree: sample.self.tile, others: new Map(sample.others) }
}

function frameOf({ grid, sample, self, others }: ReturnType<typeof start>): WorldFrame {
  const visible = visibleTiles(grid, self.tile, rules.visionRadius)
  const look = (avatar: AvatarView) => avatarLook(
    avatar, sample.cards.get(avatar.accountId) ?? null, avatar === self, false, rules.hpMax
  )
  return {
    center: tileCenter(self.tile), self: look(self), stepMs, visible,
    others: visibleAvatars(grid, visible, others).map(look),
    circles: visibleCircles(grid, visible, sample.relations.circles, rules.circleRadius, Date.now())
  }
}

// Only the simulated clock commits a new tile. Animation frames interpolate the
// camera, leaving vision, picking and the minimap at the last completed tile.
export function usePreviewWalk(
  grid: TerrainGrid, sample: PreviewSample, paused: boolean, input?: RefObject<PreviewInput | null>
): WorldFrame {
  const active = useRef<ReturnType<typeof start> | null>(null)
  const [frame, setFrame] = useState(() => frameOf(start(grid, sample)))

  useLayoutEffect(() => {
    const previous = active.current
    const sim = previous?.grid === grid && previous.sample === sample ? previous : start(grid, sample)
    active.current = sim
    setFrame(frameOf(sim))
    if (paused) return

    const held = new Map<string, Facing>()
    let animation = 0
    let stride: number | undefined
    let settle: number | undefined
    let round = 0

    function reservations(except: AccountId) {
      const taken = new Set<number>()
      if (except !== sim.self.accountId) taken.add(tileIndex(grid, sim.lastFree))
      for (const [id, other] of sim.others) {
        if (id !== except) taken.add(tileIndex(grid, other.tile))
      }
      return taken
    }

    function halt() {
      held.clear()
      window.clearTimeout(settle)
      window.clearTimeout(stride)
      window.cancelAnimationFrame(animation)
      stride = undefined
      sim.self = previewStop(grid, sim.self, sim.lastFree, reservations(sim.self.accountId))
      sim.lastFree = sim.self.tile
    }

    function stop() {
      halt()
      setFrame(frameOf(sim))
    }

    function walk(direction: Facing) {
      window.clearTimeout(settle)
      const target = nextTile(sim.self.tile, direction)
      sim.self = { ...sim.self, facing: direction }
      if (!canStand(grid, target)) {
        stop()
        return
      }
      const from = tileCenter(sim.self.tile)
      const to = tileCenter(target)
      const began = performance.now()
      setFrame(frameOf(sim))
      function moveCamera(now: number) {
        const center = interpolate(from, to, (now - began) / stepMs)
        setFrame(last => ({ ...last, center }))
        animation = window.requestAnimationFrame(moveCamera)
      }
      animation = window.requestAnimationFrame(moveCamera)
      stride = window.setTimeout(() => {
        stride = undefined
        window.cancelAnimationFrame(animation)
        const step = previewStep(grid, sim.self, direction, sim.lastFree, reservations(sim.self.accountId))
        sim.self = step.avatar
        sim.lastFree = step.lastFree
        const next = [...held.values()].at(-1)
        if (next) walk(next)
        else {
          setFrame(frameOf(sim))
          if (sim.self.tile !== sim.lastFree) settle = window.setTimeout(stop, stepMs)
        }
      }, stepMs)
    }

    function press(key: string, direction: Facing) {
      if (document.hidden || held.has(key)) return
      held.set(key, direction)
      if (stride === undefined) walk(direction)
    }
    function release(key: string) { held.delete(key) }
    if (input) input.current = { press, release }
    function down(event: KeyboardEvent) {
      const direction = worldKey(event)
      if (!direction || direction === 'map' || direction === 'close' || document.hidden ||
          editing(document.activeElement) || held.has(event.code)) return
      event.preventDefault()
      press(event.code, direction)
    }
    function up(event: KeyboardEvent) { release(event.code) }
    function onFocus(event: FocusEvent) { if (editing(event.target)) stop() }
    function onVisibility() { if (document.hidden) stop() }

    // Agents take single steps and immediately settle, in stable roster order.
    // A player's last free tile stays reserved even during a crossing.
    const directions: readonly Facing[] = ['E', 'S', 'W', 'N']
    const wander = window.setInterval(() => {
      if (document.hidden) return
      let index = round++
      for (const [id, other] of sim.others) {
        if (other.controller.kind !== 'Agent') continue
        const direction = directions[index++ % directions.length]
        if (!direction) continue
        const taken = reservations(id)
        const step = previewStep(grid, other, direction, other.tile, taken)
        sim.others.set(id, previewStop(grid, step.avatar, step.lastFree, taken))
      }
      const snapshot = frameOf(sim)
      setFrame(last => ({ ...snapshot, center: last.center }))
    }, 1200)

    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', stop)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (input) input.current = null
      halt()
      window.clearInterval(wander)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', stop)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [grid, sample, paused, input])

  return frame
}
