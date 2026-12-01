// 地形绘制（原创像素风，参照 frontend/prototype/world.html）：每格 16 像素，整张地图烘焙成一张图。
// 两个相位只在水面不同，渲染边缘每 650 ms 交替一次即得到水波动画。
import type { Terrain, TerrainGrid } from "@/shared/map/tiledMap";
import { createImage, disc, fillRect, rnd, shade, type PixelImage } from "./pixels";

export const TILE_PX = 16;
const ROOFS = ["#b5553f", "#8f7a6a", "#c07a4f", "#7d8b6b", "#a2604f", "#8a6f86"] as const;
const WALKABLE: ReadonlySet<Terrain> = new Set<Terrain>(["Grass", "Path", "Road", "Plaza"]);

type Ctx = { grid: TerrainGrid; img: PixelImage; buildingId: Int32Array; phase: 0 | 1 };

const at = (grid: TerrainGrid, x: number, y: number): Terrain | null =>
  x < 0 || y < 0 || x >= grid.width || y >= grid.height ? null : grid.cells[y * grid.width + x] ?? null;

/** 把连通的建筑格编号，每栋楼一种屋顶颜色。 */
export function labelBuildings(grid: TerrainGrid): Int32Array {
  const ids = new Int32Array(grid.width * grid.height).fill(-1);
  let next = 0;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (at(grid, x, y) !== "Building" || (ids[y * grid.width + x] ?? 0) >= 0) continue;
      const stack: Array<[number, number]> = [[x, y]];
      ids[y * grid.width + x] = next;
      while (stack.length) {
        const [cx, cy] = stack.pop()!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = cx + dx, ny = cy + dy;
          if (at(grid, nx, ny) === "Building" && ids[ny * grid.width + nx] === -1) {
            ids[ny * grid.width + nx] = next;
            stack.push([nx, ny]);
          }
        }
      }
      next++;
    }
  }
  return ids;
}

function speckle(img: PixelImage, ox: number, oy: number, k: number, a: number, ca: string, b: number, cb: string): void {
  for (let j = 0; j < TILE_PX; j++) {
    for (let i = 0; i < TILE_PX; i++) {
      const r = rnd(ox + i, oy + j, k);
      if (r < a) fillRect(img, ox + i, oy + j, 1, 1, ca);
      else if (r > 1 - b) fillRect(img, ox + i, oy + j, 1, 1, cb);
    }
  }
}

function paintGround(c: Ctx, x: number, y: number): void {
  const { grid, img } = c, t = at(grid, x, y), ox = x * TILE_PX, oy = y * TILE_PX, S = TILE_PX;
  const isGrassy = (v: Terrain | null) => v === null || !WALKABLE.has(v) || v === "Grass";
  switch (t) {
    case "Grass":
    case "Trees": {
      fillRect(img, ox, oy, S, S, t === "Grass" ? "#7cc36b" : "#69ad5b");
      speckle(img, ox, oy, 1, 0.09, "#6db35e", 0.05, "#93d17f");
      if (t === "Grass" && rnd(x, y, 7) < 0.07) {
        const fx = ox + 3 + Math.floor(rnd(x, y, 8) * 10), fy = oy + 3 + Math.floor(rnd(x, y, 9) * 10);
        const petal = (["#ffffff", "#ffd75e", "#ff9fb6", "#b9a6ff"] as const)[Math.floor(rnd(x, y, 10) * 4)] ?? "#ffffff";
        fillRect(img, fx - 1, fy, 3, 1, petal);
        fillRect(img, fx, fy - 1, 1, 3, petal);
        fillRect(img, fx, fy, 1, 1, "#f2a531");
      }
      break;
    }
    case "Path": {
      fillRect(img, ox, oy, S, S, "#dcc48f");
      speckle(img, ox, oy, 2, 0.12, "#cdb27c", 0.06, "#e8d3a3");
      const edge = "#c2a56f";
      if (isGrassy(at(grid, x, y - 1))) fillRect(img, ox, oy, S, 1, edge);
      if (isGrassy(at(grid, x, y + 1))) fillRect(img, ox, oy + S - 1, S, 1, edge);
      if (isGrassy(at(grid, x - 1, y))) fillRect(img, ox, oy, 1, S, edge);
      if (isGrassy(at(grid, x + 1, y))) fillRect(img, ox + S - 1, oy, 1, S, edge);
      break;
    }
    case "Road":
      fillRect(img, ox, oy, S, S, "#8b9098");
      speckle(img, ox, oy, 3, 0.1, "#80858d", 0.06, "#9aa0a8");
      break;
    case "Plaza":
      for (let row = 0; row < 4; row++) {
        const off = row % 2 ? 4 : 0;
        for (let col = -1; col < 3; col++) {
          const bx = ox + col * 8 + off, by = oy + row * 4;
          const x0 = Math.max(bx, ox), x1 = Math.min(bx + 8, ox + S);
          if (x1 <= x0) continue;
          fillRect(img, x0, by, x1 - x0, 4, rnd(x * 8 + col, y * 4 + row, 4) < 0.5 ? "#dcb8a2" : "#d2ac95");
          fillRect(img, x0, by, x1 - x0, 1, "#c39883");
          if (bx >= ox) fillRect(img, bx, by, 1, 4, "#c39883");
        }
      }
      break;
    case "Water": {
      fillRect(img, ox, oy, S, S, "#4aa3d6");
      for (let j = 0; j < S; j++) {
        const wy = oy + j, s = Math.floor(rnd(x, wy, 5) * 12);
        if ((wy + c.phase * 3) % 6 === 0) fillRect(img, ox + s, wy, 4, 1, "#3d90c5");
        if ((wy + c.phase * 3) % 6 === 3 && rnd(x, wy, 6) < 0.6) fillRect(img, ox + ((s + 6) % 13), wy, 2, 1, "#94d4f1");
      }
      if (at(grid, x, y - 1) !== "Water") { fillRect(img, ox, oy, S, 2, "#bfe6f7"); fillRect(img, ox, oy, S, 1, "#eaf7fd"); }
      const below = at(grid, x, y + 1);
      if (below !== "Water" && below !== null) fillRect(img, ox, oy + S - 1, S, 1, "#357db0");
      break;
    }
    case "Building":
      paintBuilding(c, x, y);
      break;
    case null:
      break;
  }
  if (t !== null && WALKABLE.has(t)) {
    if (at(grid, x, y - 1) === "Building") fillRect(img, ox, oy, S, 5, "rgba(18,28,40,0.22)");
    if (at(grid, x - 1, y) === "Building") fillRect(img, ox, oy, 3, S, "rgba(18,28,40,0.12)");
  }
}

function paintBuilding(c: Ctx, x: number, y: number): void {
  const { grid, img } = c, ox = x * TILE_PX, oy = y * TILE_PX, S = TILE_PX;
  const roof = ROOFS[(c.buildingId[y * grid.width + x] ?? 0) % ROOFS.length] ?? ROOFS[0];
  if (at(grid, x, y + 1) !== "Building") {        // 南面的一排画成墙：2.5D 的立面
    fillRect(img, ox, oy, S, S, "#ece2cf");
    fillRect(img, ox, oy, S, 3, shade(roof, -0.35));
    fillRect(img, ox, oy + 3, S, 1, shade(roof, -0.15));
    for (const wx of [3, 10]) {
      fillRect(img, ox + wx - 1, oy + 6, 5, 7, "#8a7f70");
      fillRect(img, ox + wx, oy + 7, 3, 5, "#7fb2d9");
      fillRect(img, ox + wx, oy + 7, 1, 2, "#d9eefb");
    }
    fillRect(img, ox, oy + S - 2, S, 2, "#b8ab95");
    return;
  }
  fillRect(img, ox, oy, S, S, roof);
  const seam = shade(roof, -0.14);
  for (let j = 3; j < S; j += 4) fillRect(img, ox, oy + j, S, 1, seam);
  for (let j = 0; j < S; j += 4) {
    const s = (y * 4 + j / 4) % 2 ? 2 : 6;
    fillRect(img, ox + s, oy + j, 1, 3, seam);
    fillRect(img, ox + s + 8, oy + j, 1, 3, seam);
  }
  const n = at(grid, x, y - 1) !== "Building", w = at(grid, x - 1, y) !== "Building", e = at(grid, x + 1, y) !== "Building";
  const outline = shade(roof, -0.45);
  if (n) { fillRect(img, ox, oy, S, 1, outline); fillRect(img, ox, oy + 1, S, 2, shade(roof, 0.28)); }
  if (w) { fillRect(img, ox, oy, 1, S, outline); fillRect(img, ox + 1, oy + (n ? 1 : 0), 2, S, shade(roof, 0.12)); }
  if (e) { fillRect(img, ox + S - 1, oy, 1, S, outline); fillRect(img, ox + S - 3, oy + (n ? 3 : 0), 2, S, shade(roof, -0.25)); }
  if (!n && !w && !e && at(grid, x, y + 2) === "Building") {   // 屋顶设备：通风口与天窗
    const r = rnd(x, y, 21);
    if (r < 0.05) {
      fillRect(img, ox + 5, oy + 6, 8, 7, "rgba(20,24,30,0.28)");
      fillRect(img, ox + 4, oy + 4, 8, 7, "#c9ccd1");
      fillRect(img, ox + 4, oy + 9, 8, 2, "#9da3ab");
      fillRect(img, ox + 5, oy + 5, 6, 1, "#6f757e");
      fillRect(img, ox + 5, oy + 7, 6, 1, "#6f757e");
    } else if (r < 0.09) {
      fillRect(img, ox + 3, oy + 4, 10, 8, shade(roof, -0.4));
      fillRect(img, ox + 4, oy + 5, 8, 6, "#8fc3e3");
      fillRect(img, ox + 4, oy + 5, 3, 2, "#d6eefa");
    }
  }
}

function paintTree(c: Ctx, x: number, y: number): void {
  const { grid, img } = c;
  const cx = x * TILE_PX + 8 + Math.round((rnd(x, y, 11) - 0.5) * 4);
  const cy = y * TILE_PX + 6 + Math.round((rnd(x, y, 12) - 0.5) * 3);
  const r = 8 + Math.floor(rnd(x, y, 13) * 2);
  if (at(grid, x, y + 1) !== "Trees") {
    fillRect(img, cx - 6, y * TILE_PX + 13, 13, 3, "rgba(20,45,20,0.28)");
    fillRect(img, cx - 1, y * TILE_PX + 11, 3, 4, "#6b4a2f");
  }
  disc(img, cx, cy, r + 1, "#2b5a31");
  disc(img, cx, cy, r, "#3d8545");
  disc(img, cx - 2, cy - 2, r - 3, "#4c9a50");
  disc(img, cx - 3, cy - 4, 2, "#64b45c");
  fillRect(img, cx + 2, cy + 3, 2, 1, "#2f6a37");
  fillRect(img, cx - 4, cy + 4, 1, 1, "#2f6a37");
}

/** 烘焙整张地图（宽 = 格数 × 16）。同样的地图与相位永远得到同样的像素。 */
export function paintTerrain(grid: TerrainGrid, phase: 0 | 1, buildingId: Int32Array = labelBuildings(grid)): PixelImage {
  const img = createImage(grid.width * TILE_PX, grid.height * TILE_PX);
  const c: Ctx = { grid, img, buildingId, phase };
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) paintGround(c, x, y);
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) if (at(grid, x, y) === "Trees") paintTree(c, x, y);
  return img;
}

const MINI: Readonly<Record<Terrain, string>> = {
  Grass: "#7cc36b", Trees: "#3d8545", Path: "#dcc48f", Road: "#8b9098", Plaza: "#d6b09a", Water: "#4aa3d6", Building: "#a06150",
};

/** 小地图与大地图：每格 1 像素。 */
export function paintMinimap(grid: TerrainGrid): PixelImage {
  const img = createImage(grid.width, grid.height);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const t = at(grid, x, y);
      if (t) fillRect(img, x, y, 1, 1, MINI[t]);
    }
  }
  return img;
}
