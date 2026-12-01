import type { Tile } from "@/infrastructure/contract";

export type Pos = { x: number; y: number };

export function tileCenter(tile: Tile): Pos {
  return { x: tile.x + 0.5, y: tile.y + 0.5 };
}

export const viewportTileSize = (width: number, height: number) => Math.min(width / 25, height / 15);

/** 将指定的连续地图坐标对齐视口中心，返回地图左上角的像素坐标。 */
export function cameraOrigin(
  center: { x: number; y: number },
  viewport: { width: number; height: number },
  tilePx: number,
): { x: number; y: number } {
  return {
    x: viewport.width / 2 - center.x * tilePx,
    y: viewport.height / 2 - center.y * tilePx,
  };
}
