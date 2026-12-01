import { terrainAt, type TerrainGrid } from "./tiledMap";

type Tile = { x: number; y: number };

function clearRay(grid: TerrainGrid, from: Tile, to: Tile): boolean {
  let { x, y } = from;
  const dx = Math.abs(to.x - x);
  const dy = -Math.abs(to.y - y);
  const sx = Math.sign(to.x - x);
  const sy = Math.sign(to.y - y);
  let error = dx + dy;
  while (x !== to.x || y !== to.y) {
    const twice = 2 * error;
    if (twice >= dy) {
      error += dy;
      x += sx;
    }
    if (twice <= dx) {
      error += dx;
      y += sy;
    }
    if (x !== to.x || y !== to.y) {
      const terrain = grid.cells[y * grid.width + x];
      if (terrain === "Building" || terrain === "Trees") return false;
    }
  }
  return true;
}

export function visibleTiles(grid: TerrainGrid, from: { x: number; y: number }, radius: number): Set<string> { // [FROZEN]
  const visible = new Set<string>();
  if (!Number.isInteger(radius) || radius < 0 || terrainAt(grid, from) === null) return visible;
  for (let y = Math.max(0, from.y - radius); y <= Math.min(grid.height - 1, from.y + radius); y++) {
    for (let x = Math.max(0, from.x - radius); x <= Math.min(grid.width - 1, from.x + radius); x++) {
      if ((x - from.x) ** 2 + (y - from.y) ** 2 > radius ** 2) continue;
      const tile = { x, y };
      if (clearRay(grid, from, tile) || clearRay(grid, tile, from)) visible.add(`${x},${y}`);
    }
  }
  return visible;
}
