import { useLayoutEffect, useRef, useState } from 'react'
import type { WorldSender } from '@/apis/realtime/WorldSender'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { Tile } from '@/apis/world/objects/Tile'
import type { Facing } from '@/apis/world/objects/movement/Facing'
import type { WalkSeq } from '@/apis/world/objects/movement/WalkSeq'
import { getLiveWorldSnap, subscribeLiveWorld, useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { nextTile, replayPending } from '../../functions/control/pilot'
import { worldControl } from '../../functions/control/worldControl'
import { editing, worldKey } from '../../functions/control/worldKeys'
import { tileCenter } from '../../functions/map/camera'
import { canStand, portalAt } from '../../functions/map/terrain'
import type { PendingStep } from '../../objects/PendingStep'
import type { PilotTarget } from '../../objects/map/PilotTarget'
import type { TerrainGrid } from '../../objects/map/TerrainGrid'

function sendStep(send: WorldSender, direction: Facing, nowMs: number): PendingStep | null {
  if (send.kind !== 'pilot') return null
  const seq = send.walk(direction)
  return seq === null ? null : { input: { seq, direction }, sentAtMs: nowMs }
}

function sendStop(send: WorldSender): WalkSeq | null {
  return send.kind === 'pilot' ? send.stop() : null
}

export type DoorControl = {
  open: (entrance: Tile) => Tile | null
  cancel: () => void
}

export function usePilotMovement(
  grid: TerrainGrid | null, rules: GameRules | null,
  canMove: boolean, suspended: boolean, send: WorldSender, doors?: DoorControl
): PilotTarget | null {
  const latestDoors = useRef(doors)
  useLayoutEffect(() => { latestDoors.current = doors })
  const grant = useLiveWorldSelect(live => live.connection)
  const revision = useLiveWorldSelect(live => live.gate?.presence.revision)
  const [target, setTarget] = useState<PilotTarget | null>(null)
  const paused = useRef(suspended)
  const stopForOverlay = useRef<(() => void) | null>(null)
  const speed = rules?.walkSpeedTilesPerSec

  // 展开地图只打断动作。同一授权下保留停步序号，直到服务端确认。
  useLayoutEffect(() => {
    paused.current = suspended
    if (suspended) stopForOverlay.current?.()
  }, [suspended])

  useLayoutEffect(() => {
    setTarget(null)
    if (!grid || !canMove || !speed || !revision || send.kind !== 'pilot') return
    const terrain = grid
    const stepMs = Math.max(1, Math.round(1000 / speed))
    const held = new Map<string, Facing>()
    let pending: readonly PendingStep[] = []
    let stopSeq: WalkSeq | null = null
    let lastStep = -Infinity
    let repeat: number | undefined
    let deadline: number | undefined
    let releaseGuard: number | undefined
    let holdTimer: number | undefined
    let lastConfirmed: Tile | null = null
    let disposed = false

    function cancelReleaseGuard() {
      window.clearTimeout(releaseGuard)
      releaseGuard = undefined
    }

    function clearKeys() {
      held.clear()
      cancelReleaseGuard()
      window.clearTimeout(repeat)
      repeat = undefined
    }

    function reset() {
      clearKeys()
      window.clearTimeout(holdTimer)
      holdTimer = undefined
      window.clearTimeout(deadline)
      pending = []
      lastStep = -Infinity
      stopSeq = null
      lastConfirmed = null
      if (!disposed) setTarget(null)
    }

    function currentTile() {
      const live = getLiveWorldSnap()
      const control = worldControl(live, Date.now())
      if (disposed || live.connection !== grant || live.gate?.presence.revision !== revision ||
          !control.canMove || control.avatar.scene !== terrain.scene) return null
      return control.avatar.tile
    }

    function aim(tile: Tile, motion: PilotTarget['motion']) {
      const center = tileCenter(tile)
      setTarget(old => old?.motion === motion && old.center.x === center.x && old.center.y === center.y
        ? old : { center, motion })
    }

    function sync() {
      const tile = currentTile()
      if (!tile) { reset(); return }
      const live = getLiveWorldSnap()
      window.clearTimeout(deadline)
      const until = live.gate?.presence.manualUntil
      if (until && live.gate?.presence.delegation === 'Agent') {
        deadline = window.setTimeout(sync, Math.max(1, Date.parse(until) - Date.now()))
      }
      const previous = lastConfirmed
      lastConfirmed = tile
      const predicting = pending.length > 0 || stopSeq !== null
      const replay = replayPending(tile, live.resolvedThrough, pending, stopSeq, t => canStand(terrain, t))
      pending = replay.remaining
      stopSeq = replay.stopSeq
      if (pending.length < 2) cancelReleaseGuard()
      if (stopSeq === null && holdTimer !== undefined) {
        window.clearTimeout(holdTimer)
        holdTimer = undefined
      }
      if (stopSeq !== null) {
        aim(tile, holdTimer === undefined ? 'correct' : 'hold')
      } else if (predicting) {
        aim(replay.to, pending.length ? 'walk' : 'correct')
      } else if (!previous) {
        aim(tile, live.self?.route ? 'walk' : 'snap')
      } else if (previous.x !== tile.x || previous.y !== tile.y) {
        // 自动寻路只画已确认的相邻格。长距离纠偏直接回到真实位置。
        const adjacent = Math.abs(previous.x - tile.x) + Math.abs(previous.y - tile.y) === 1
        aim(tile, adjacent ? 'walk' : 'snap')
      }
    }

    function stop(force = false) {
      const active = held.size > 0 || pending.length > 0 || !!getLiveWorldSnap().self?.route
      clearKeys()
      if (!currentTile()) { reset(); return }
      if ((!active && !force) || stopSeq !== null) return
      const seq = sendStop(send)
      if (!currentTile()) { reset(); return }
      if (seq === null) { reset(); sync(); return }
      stopSeq = seq
      // 急停先定住画面，等停步回执再校正。超时只解除画面冻结，仍按序号拦截输入。
      holdTimer = window.setTimeout(() => {
        holdTimer = undefined
        sync()
      }, 2 * stepMs)
      sync()
    }

    function pump() {
      repeat = undefined
      const direction = Array.from(held.values()).at(-1)
      if (!direction || paused.current || document.hidden) return
      const tile = currentTile()
      if (!tile) { reset(); return }
      const now = Date.now()
      // 门格站不上去。确认自己就在门边后，朝门再走一步就是过门，不发送必然被拒的步子。
      const at = replayPending(tile, getLiveWorldSnap().resolvedThrough, pending, stopSeq, t => canStand(terrain, t)).to
      const ahead = (direction === 'W' && at.x === 0) || (direction === 'N' && at.y === 0) ? null : nextTile(at, direction)
      const door = latestDoors.current && ahead && portalAt(terrain, ahead) ? ahead : null
      if (door && !pending.length && stopSeq === null) {
        clearKeys()
        latestDoors.current?.open(door)
        return
      }
      if (!door && now - lastStep >= stepMs && pending.length < 4 && stopSeq === null) {
        const step = sendStep(send, direction, now)
        if (!step || !currentTile()) { reset(); sync(); return }
        pending = [...pending, step]
        lastStep = now
        sync()
      }
      if (held.size > 0) {
        const wait = lastStep + stepMs - now
        repeat = window.setTimeout(pump, wait > 0 ? wait : stepMs)
      }
    }

    function down(e: KeyboardEvent) {
      if (paused.current || document.hidden || editing(e.target) ||
          document.querySelector('dialog[open]') || !currentTile()) return
      const action = worldKey(e)
      if (!action || action === 'map') return
      e.preventDefault()
      latestDoors.current?.cancel()
      if (action === 'close') { stop(true); return }
      if (held.has(e.code)) return
      cancelReleaseGuard()
      held.set(e.code, action)
      if (repeat === undefined) pump()
    }

    function up(e: KeyboardEvent) {
      if (!held.delete(e.code) || held.size) return
      // 每条 Walk 只走一格。松键立即停发，让已起步的一格走完，避免取消半步再退回旧格。
      clearKeys()
      const oldest = pending[0]
      if (!oldest || pending.length < 2 || stopSeq !== null) return
      // 连走时上一格的回执常比下一步稍晚，给它半拍余量。确有积压时仍急停。
      const grace = oldest.sentAtMs + 1.5 * stepMs - Date.now()
      if (pending.length > 2 || grace <= 0) stop()
      else releaseGuard = window.setTimeout(() => stop(), grace)
    }

    const interrupt = () => stop()
    const focus = (e: FocusEvent) => { if (editing(e.target) || document.querySelector('dialog[open]')) stop() }
    const visibility = () => { if (document.hidden) stop() }
    const unsubscribe = subscribeLiveWorld(sync)
    stopForOverlay.current = interrupt
    sync()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', interrupt)
    document.addEventListener('focusin', focus)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      disposed = true
      unsubscribe()
      stopForOverlay.current = null
      reset()
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', interrupt)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [grid?.scene, grid?.cells, grid?.portals, grid?.width, grid?.height, speed, grant, revision, send, canMove])

  return canMove && grid && rules ? target : null
}

