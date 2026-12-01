import { expect, it } from "vitest";
import vectors from "../../../../contract/test-vectors/vision.json";
import { walkableTerrain, type Terrain } from "./tiledMap";
import { visibleTiles } from "./vision";

function terrain(name: string): Terrain {
  if (!Object.hasOwn(walkableTerrain, name)) throw new Error(`Unknown terrain ${name}`);
  return name as Terrain;
}

for (const vector of vectors) {
  it(vector.name, () => {
    const grid = {
      version: "test", tileSize: 16, spawn: vector.from, height: vector.grid.length,
      width: vector.grid[0]!.length, cells: vector.grid.flat().map(terrain),
    };
    expect(visibleTiles(grid, vector.from, vector.radius)).toEqual(new Set(vector.visible));
  });
}
