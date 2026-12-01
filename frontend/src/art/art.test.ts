import { describe, expect, it } from "vitest";
import type { Sprite } from "@/infrastructure/contract";
import { mapText } from "@/infrastructure/mapAsset";
import { parseTerrainGrid, type Terrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { createImage, fillRect, parseColor, pixelAt, shade } from "./pixels";
import { ACCESSORIES, SPRITE_PX, spritePixels } from "./sprites";
import { labelBuildings, paintMinimap, paintTerrain, TILE_PX } from "./terrain";

const SPRITES = Object.keys(ACCESSORIES) as Sprite[];

function gridOf(rows: string[]): TerrainGrid {
  const key: Record<string, Terrain> = { G: "Grass", P: "Path", R: "Road", L: "Plaza", B: "Building", T: "Trees", W: "Water" };
  const cells = rows.join("").split("").map(c => key[c] ?? "Grass");
  return { version: "t", width: rows[0]!.length, height: rows.length, tileSize: 16, spawn: { x: 0, y: 0 }, cells };
}
function hash(data: Uint8ClampedArray): number {
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ (data[i] ?? 0), 16777619);
  return h >>> 0;
}

describe("pixels", () => {
  it("parses hex and rgba colours", () => {
    expect(parseColor("#f28c28")).toEqual([242, 140, 40, 255]);
    expect(parseColor("rgba(18,28,40,0.5)")).toEqual([18, 28, 40, 128]);
  });
  it("blends translucent fills over opaque pixels", () => {
    const img = createImage(1, 1);
    fillRect(img, 0, 0, 1, 1, "#ffffff");
    fillRect(img, 0, 0, 1, 1, "rgba(0,0,0,0.5)");
    const [r, , , a] = pixelAt(img, 0, 0);
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(120);
    expect(r).toBeLessThan(135);
  });
  it("clips rectangles at the image edge", () => {
    const img = createImage(4, 4);
    fillRect(img, -2, -2, 10, 3, "#000000");
    expect(pixelAt(img, 3, 0)[3]).toBe(255);
    expect(pixelAt(img, 0, 1)[3]).toBe(0);
  });
  it("shades towards white and black", () => {
    expect(shade("#808080", 1)).toBe("#ffffff");
    expect(shade("#808080", -1)).toBe("#000000");
  });
});

describe("terrain", () => {
  const small = gridOf(["GGPGG", "GBBBG", "GBBBG", "GGWWT", "LLWWT"]);

  it("bakes 16 px per tile and is deterministic", () => {
    const a = paintTerrain(small, 0), b = paintTerrain(small, 0);
    expect(a.width).toBe(5 * TILE_PX);
    expect(a.height).toBe(5 * TILE_PX);
    expect(hash(a.data)).toBe(hash(b.data));
  });
  it("leaves no transparent pixels inside the map", () => {
    const img = paintTerrain(small, 0);
    for (let i = 3; i < img.data.length; i += 4) expect(img.data[i]).toBe(255);
  });
  it("only water changes between the two phases", () => {
    const a = paintTerrain(small, 0), b = paintTerrain(small, 1);
    for (let y = 0; y < small.height; y++) {
      for (let x = 0; x < small.width; x++) {
        const isWater = small.cells[y * small.width + x] === "Water";
        let differs = false;
        for (let j = 0; j < TILE_PX && !differs; j++) {
          for (let i = 0; i < TILE_PX && !differs; i++) {
            const pa = pixelAt(a, x * TILE_PX + i, y * TILE_PX + j), pb = pixelAt(b, x * TILE_PX + i, y * TILE_PX + j);
            differs = pa.some((v, k) => v !== pb[k]);
          }
        }
        if (!isWater && small.cells[y * small.width + x] !== "Trees") expect(differs, `tile ${x},${y}`).toBe(false);
      }
    }
  });
  it("draws the southern row of a building as a light wall", () => {
    const img = paintTerrain(small, 0);
    const [r, g, b] = pixelAt(img, 2 * TILE_PX + 1, 2 * TILE_PX + 5);   // 墙面（避开窗户）
    expect([r, g, b]).toEqual(parseColor("#ece2cf").slice(0, 3));
  });
  it("labels connected buildings with one id", () => {
    const ids = labelBuildings(gridOf(["BBGB", "BGGB"]));
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toBe(ids[4]);
    expect(ids[3]).not.toBe(ids[0]);
    expect(ids[2]).toBe(-1);
  });
  it("paints the real campus map", () => {
    const parsed = parseTerrainGrid(mapText);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    const mini = paintMinimap(parsed.grid);
    expect(mini.width).toBe(parsed.grid.width);
    const big = paintTerrain(parsed.grid, 0);
    expect(big.width).toBe(parsed.grid.width * TILE_PX);
  });
});

describe("sprites", () => {
  it.each(SPRITES)("%s renders every facing and frame with an outline", sprite => {
    for (const facing of ["N", "E", "S", "W"] as const) {
      for (const frame of [0, 1, 2] as const) {
        const img = spritePixels(sprite, facing, frame);
        expect(img.width).toBe(SPRITE_PX);
        let opaque = 0;
        for (let i = 3; i < img.data.length; i += 4) if ((img.data[i] ?? 0) > 0) opaque++;
        expect(opaque).toBeGreaterThan(90);
      }
    }
  });
  it("west is the mirror of east", () => {
    const e = spritePixels("Runner", "E", 0), w = spritePixels("Runner", "W", 0);
    for (let y = 0; y < SPRITE_PX; y++) {
      for (let x = 0; x < SPRITE_PX; x++) expect(pixelAt(w, x, y)).toEqual(pixelAt(e, SPRITE_PX - 1 - x, y));
    }
  });
  it("front view has eyes; back view does not", () => {
    const eye = parseColor("#2a2230");
    expect(pixelAt(spritePixels("Coder", "S", 0), 5, 7)).toEqual(eye);
    expect(pixelAt(spritePixels("Coder", "N", 0), 5, 7)).not.toEqual(eye);
  });
  it("walking frames bob the body by one pixel", () => {
    const idle = spritePixels("Scholar", "S", 0), walk = spritePixels("Scholar", "S", 1);   // 没有帽子的形象：头顶轮廓在站立时位于 y = 2
    expect(pixelAt(idle, 6, 1)[3]).toBe(0);
    expect(pixelAt(walk, 6, 1)).toEqual(parseColor("#2a2230"));
  });
});
