import { TileSchema, type Tile } from '@/apis/world/objects/Tile'
import type { Facing } from '@/apis/world/objects/movement/Facing'
import type { WalkSeq } from '@/apis/world/objects/movement/WalkSeq'
import type { Pos } from '../../objects/map/Pos'
import type { PendingStep } from '../../objects/PendingStep'

const delta = {
  N: { x: 0, y: -1 }, E: { x: 1, y: 0 },
  S: { x: 0, y: 1 }, W: { x: -1, y: 0 }
} satisfies Record<Facing, Pos>

export function nextTile(from: Tile, direction: Facing): Tile {
  const step = delta[direction]
  return TileSchema.parse({ x: from.x + step.x, y: from.y + step.y })
}

export function interpolate(from: Pos, to: Pos, progress: number): Pos {
  const t = Math.max(0, Math.min(progress, 1))
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
}

export function replayPending(
  confirmed: Tile,
  resolvedThrough: WalkSeq | null,
  pending: readonly PendingStep[],
  stopSeq: WalkSeq | null,
  canEnter: (tile: Tile) => boolean
): {
  remaining: readonly PendingStep[]
  stopSeq: WalkSeq | null
  from: Tile
  to: Tile
  startedAtMs: number | null
} {
  const remaining = resolvedThrough === null ? pending : pending.filter(p => p.input.seq > resolvedThrough)
  if (stopSeq !== null && (resolvedThrough === null || resolvedThrough < stopSeq)) {
    return { remaining, stopSeq, from: confirmed, to: confirmed, startedAtMs: null }
  }

  // 始终从最新确认格推演。相同步号下，穿行中的人仍可能退回原格。
  let from = confirmed
  let to = confirmed
  let startedAtMs: number | null = null
  for (const step of remaining) {
    from = to
    const next = nextTile(from, step.input.direction)
    if (canEnter(next)) to = next
    startedAtMs = step.sentAtMs
  }
  return { remaining, stopSeq: null, from, to, startedAtMs }
}
