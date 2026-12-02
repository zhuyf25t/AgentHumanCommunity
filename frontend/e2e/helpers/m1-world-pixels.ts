import { readFileSync } from "node:fs";
import type { Locator } from "@playwright/test";
import { pixelAt } from "../../src/art/pixels";
import { spritePixels } from "../../src/art/sprites";
import { paintTerrain, TILE_PX } from "../../src/art/terrain";
import type { Facing, Tile } from "../../src/infrastructure/contract";
import { VIEW_TILES } from "../../src/infrastructure/canvas/WorldCanvas";
import type { Pos } from "../../src/shared/map/camera";
import { parseTerrainGrid } from "../../src/shared/map/tiledMap";

const map = parseTerrainGrid(readFileSync(new URL("../../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8"));
if (map.kind !== "ok") throw new Error(map.reason);
export const campusGrid = map.grid;

let ground: ReturnType<typeof paintTerrain> | undefined;

export function terrainSample(tile: Tile) {
  ground ??= paintTerrain(campusGrid, 0);
  const x = tile.x * TILE_PX + TILE_PX / 2;
  const y = tile.y * TILE_PX + TILE_PX / 2;
  return { x, y, rgba: pixelAt(ground, x, y) };
}

export function scholarSamples(tile: Tile, facing: Facing) {
  const sprite = spritePixels("Scholar", facing, 0);
  // Compare outline and body pixels within the tile, clear of the name and shadow.
  const points = [[2, 6], [4, 5], [8, 5], [11, 5], [6, 9], [11, 12], [8, 13]] as const;
  return points.map(([x, y]) => ({
    x: tile.x * TILE_PX + x,
    y: tile.y * TILE_PX + y - 2,
    rgba: pixelAt(sprite, x, y),
  }));
}

export function readWorldPixels(canvas: Locator, observer: Pos, points: ReadonlyArray<Pos>) {
  return canvas.evaluate((node, { observer, points, view, tileSize }) => {
    const element = node as HTMLCanvasElement;
    const ctx = element.getContext("2d");
    if (!ctx) throw new Error("世界缺少 2D 画布");
    // The desktop renderer centers the observer in its low-resolution buffer before nearest-neighbor scaling.
    const scale = Math.min(element.width / (view.width * tileSize), element.height / (view.height * tileSize));
    const left = Math.round(observer.x * tileSize) - Math.floor((Math.ceil(element.width / scale) + 1) / 2);
    const top = Math.round(observer.y * tileSize) - Math.floor((Math.ceil(element.height / scale) + 1) / 2);
    return points.map(point => {
      const x = Math.floor((point.x - left + 0.5) * scale);
      const y = Math.floor((point.y - top + 0.5) * scale);
      if (x < 0 || y < 0 || x >= element.width || y >= element.height) {
        throw new Error("世界像素 (" + point.x + ", " + point.y + ") 超出画布");
      }
      return Array.from(ctx.getImageData(x, y, 1, 1).data);
    });
  }, { observer, points, view: VIEW_TILES, tileSize: TILE_PX });
}
