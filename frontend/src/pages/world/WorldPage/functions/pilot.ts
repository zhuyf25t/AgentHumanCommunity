import type { Facing, GameRules, Tile } from "@/infrastructure/contract";
import type { Pos } from "@/shared/map/camera";

export function nextTile(from: Tile, dir: Facing): Tile {
  switch (dir) {
    case "N": return { x: from.x, y: from.y - 1 };
    case "E": return { x: from.x + 1, y: from.y };
    case "S": return { x: from.x, y: from.y + 1 };
    case "W": return { x: from.x - 1, y: from.y };
  }
}

/** 已经发出、还没被服务器确认的一步（066）。 */
export type PendingStep = { seq: number; dir: Facing };

/**
 * 066：服务器回滚到 `tile` 时，序号不超过 `seq` 的输入都已处理完（应用或丢弃）。
 * 之后发出的输入服务器会从 `tile` 接着走，所以本地也在 `tile` 上按顺序重放它们。
 * 返回仍待确认的输入，以及最后一步（正在播放的那一步）的起点和终点；走不通的步子原地不动。
 * `seq` 为 null（旧服务器）时丢弃全部预测。
 */
export function replayAfterRewind(tile: Tile, pending: readonly PendingStep[], seq: number | null,
  canEnter: (tile: Tile) => boolean): { remaining: PendingStep[]; from: Tile; to: Tile } {
  const remaining = seq === null ? [] : pending.filter(step => step.seq > seq);
  let from = tile;
  for (const step of remaining.slice(0, -1)) {
    const next = nextTile(from, step.dir);
    if (canEnter(next)) from = next;
  }
  const last = remaining.at(-1);
  const target = last ? nextTile(from, last.dir) : from;
  return { remaining, from, to: last && canEnter(target) ? target : from };
}

export function interpolate(from: Pos, to: Pos, progress: number): Pos {
  const t = Math.min(1, Math.max(0, progress));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

export function teleportCost(from: Pos, to: Tile, rules: GameRules): number {
  const distance = Math.hypot(to.x + 0.5 - from.x, to.y + 0.5 - from.y);
  return Math.min(rules.teleportMaxCost, rules.teleportBaseCost + rules.teleportCostPerTile * distance);
}

export function retryDelayMs(attempt: number): number {
  return Math.min(10_000, 1000 * 2 ** attempt);
}
