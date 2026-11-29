import { terrainPalette } from "@/shared/theme";
import type { TerrainGrid } from "./tiledMap";

/** 每格一个像素，按行输出 RGBA 字节。 */
export function terrainPixels(grid: TerrainGrid): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(grid.width * grid.height * 4);
  grid.cells.forEach((terrain, index) => {
    const rgb = Number.parseInt(terrainPalette[terrain].slice(1), 16);
    const offset = index * 4;
    pixels[offset] = rgb >> 16;
    pixels[offset + 1] = (rgb >> 8) & 0xff;
    pixels[offset + 2] = rgb & 0xff;
    pixels[offset + 3] = 255;
  });
  return pixels;
}
