import { expect, it } from "vitest";
import { mapText } from "@/infrastructure/mapAsset";
import { terrainPixels } from "./terrainPixels";
import { parseTerrainGrid } from "./tiledMap";

it("B4 renders the auditorium cells as opaque RGBA pixels in row-major order", () => {
  const result = parseTerrainGrid(mapText);
  if (result.kind === "invalid") throw new Error(result.reason);

  const pixels = terrainPixels(result.grid);
  const pixelAt = (x: number, y: number) => {
    const offset = (y * result.grid.width + x) * 4;
    return Array.from(pixels.subarray(offset, offset + 4));
  };

  expect(pixels).toHaveLength(100 * 75 * 4);
  expect(pixelAt(50, 37)).toEqual([0xb5, 0x65, 0x5a, 255]);
  expect(pixelAt(61, 35)).toEqual([0x8f, 0xcf, 0x6b, 255]);
  expect(pixels.every((value, index) => index % 4 !== 3 || value === 255)).toBe(true);
});
