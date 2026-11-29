import type { GameRules, Pos, Tile } from "@/infrastructure/contract";

export type Heading = { up: boolean; down: boolean; left: boolean; right: boolean };

export function advance(pos: Pos, heading: Heading, dtSec: number, rules: GameRules, walkable: (tile: Tile) => boolean): Pos {
  const dx = Number(heading.right) - Number(heading.left);
  const dy = Number(heading.down) - Number(heading.up);
  if ((dx === 0 && dy === 0) || !Number.isFinite(dtSec) || dtSec <= 0) return pos;
  const distance = rules.walkSpeedTilesPerSec * dtSec / Math.hypot(dx, dy);

  // Check every crossed tile so a long frame cannot skip a one-tile wall.
  function moveAxis(start: number, delta: number, open: (cell: number) => boolean): number {
    const end = start + delta;
    const step = Math.sign(delta);
    for (let cell = Math.floor(start); cell !== Math.floor(end); ) {
      cell += step;
      if (!open(cell)) return start;
    }
    return end;
  }

  const x = moveAxis(pos.x, dx * distance, (cell) => walkable({ x: cell, y: Math.floor(pos.y) }));
  const y = moveAxis(pos.y, dy * distance, (cell) => walkable({ x: Math.floor(x), y: cell }));
  return x === pos.x && y === pos.y ? pos : { x, y };
}

export function teleportCost(from: Pos, to: Tile, rules: GameRules): number {
  const distance = Math.hypot(to.x + 0.5 - from.x, to.y + 0.5 - from.y);
  return Math.min(rules.teleportMaxCost, rules.teleportBaseCost + rules.teleportCostPerTile * distance);
}

export function retryDelayMs(attempt: number): number {
  return Math.min(10_000, 1000 * 2 ** attempt);
}

export const maxCatchUpSec = 0.5;
export const subStepSec = 0.1;

export function advanceFor(
  pos: Pos, heading: Heading, elapsedSec: number, rules: GameRules, walkable: (tile: Tile) => boolean,
): Pos {
  if (!Number.isFinite(elapsedSec) || elapsedSec <= 0) return pos;
  const duration = Math.min(elapsedSec, maxCatchUpSec);
  const steps = Math.ceil(duration / subStepSec);
  const dtSec = duration / steps;
  let current = pos;
  for (let i = 0; i < steps; i++) {
    current = advance(current, heading, dtSec, rules, walkable);
  }
  return current;
}
