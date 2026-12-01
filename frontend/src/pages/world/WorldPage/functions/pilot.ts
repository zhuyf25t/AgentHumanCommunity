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
