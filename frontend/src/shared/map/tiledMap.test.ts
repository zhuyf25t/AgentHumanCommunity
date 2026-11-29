import { expect, it } from "vitest";
import type { MapMeta } from "@/infrastructure/contract";
import { mapText } from "@/infrastructure/mapAsset";
import { mismatchWith, parseTerrainGrid, terrainAt, type Terrain, type TerrainGrid } from "./tiledMap";

function accepted(text: string): TerrainGrid {
  const result = parseTerrainGrid(text);
  if (result.kind !== "ok") throw new Error(result.reason);
  return result.grid;
}

function invalid(text: string): string {
  const result = parseTerrainGrid(text);
  if (result.kind !== "invalid") throw new Error("无效地图被接受");
  return result.reason;
}

// 稀疏局部 ID，firstgid 不为 1；省略的 Tiled 属性 type 与后端一样可由 value 判定。
function smallMap() {
  return {
    orientation: "orthogonal", infinite: false, width: 2, height: 1, tilewidth: 16, tileheight: 16,
    layers: [{ type: "tilelayer", name: "terrain", width: 2, height: 1, data: [14, 10] }],
    tilesets: [{ firstgid: 10, tiles: [
      { id: 4, properties: [{ name: "terrain", value: "Grass" }, { name: "walkable", value: true }] },
      { id: 0, properties: [{ name: "terrain", value: "Water" }, { name: "walkable", value: false }] },
    ] }],
    properties: [
      { name: "version", value: "tiny" }, { name: "spawnX", value: 0 }, { name: "spawnY", value: 0 },
      { name: "attribution", value: "© 地图作者" },
    ],
  };
}

it("B1 parses the auditorium metadata, all seven terrain counts and row-major cells", () => {
  const grid = accepted(mapText);
  expect(grid).toMatchObject({ version: "m0-auditorium-20261129", width: 100, height: 75, tileSize: 16, spawn: { x: 61, y: 35 } });
  const counts: Record<Terrain, number> = { Grass: 0, Path: 0, Road: 0, Plaza: 0, Building: 0, Trees: 0, Water: 0 };
  for (const terrain of grid.cells) counts[terrain]++;
  expect(counts).toEqual({ Grass: 2992, Path: 1372, Road: 0, Plaza: 232, Building: 1187, Trees: 1186, Water: 531 });
  expect(terrainAt(grid, { x: 50, y: 37 })).toBe("Building");
  expect(terrainAt(grid, { x: 61, y: 35 })).toBe("Grass");
  expect(terrainAt(grid, { x: 100, y: 0 })).toBeNull();
  expect(terrainAt(grid, { x: -1, y: 1 })).toBeNull();
});

it("B2 distinguishes the first failing stage in each of the seven validation groups", () => {
  const map = smallMap();
  const layer = map.layers[0]!;
  const set = map.tilesets[0]!;
  const firstTile = set.tiles[0]!;
  const cases = [
    { ...map, orientation: "isometric" },
    { ...map, tileheight: 8 },
    { ...map, layers: [layer, layer] },
    { ...map, tilesets: [{ ...set, tiles: [{ ...firstTile, properties: [{ name: "terrain", value: "Grass" }, { name: "walkable", value: false }] }] }] },
    { ...map, layers: [{ ...layer, data: [11, 10] }] },
    { ...map, properties: map.properties.filter(({ name }) => name !== "version") },
    { ...map, properties: map.properties.map(p => p.name === "spawnX" ? { ...p, value: 1 } : p) },
  ];
  const reasons = cases.map(c => invalid(JSON.stringify(c)));
  expect(new Set(reasons).size).toBe(7);
  expect(invalid("{")).toBe(reasons[0]);
  expect(invalid(JSON.stringify({ ...cases[0], tileheight: 8 }))).toBe(reasons[0]);
});

it("B2 resolves sparse IDs and rejects reserved GIDs, duplicate IDs and ambiguous properties", () => {
  const map = smallMap();
  const set = map.tilesets[0]!;
  const layer = map.layers[0]!;
  expect(accepted(JSON.stringify(map)).cells).toEqual(["Grass", "Water"]);
  for (const bad of [
    { ...map, tilesets: [{ ...set, source: "external.tsx" }] },
    { ...map, tilesets: [{ ...set, tiles: [...set.tiles, set.tiles[0]] }] },
    { ...map, tilewidth: 2 ** 31, tileheight: 2 ** 31 },
    { ...map, properties: [...map.properties, { name: "spawnX", value: 0 }] },
    { ...map, properties: map.properties.map(p => p.name === "spawnX" ? { ...p, type: "float" } : p) },
    ...[0, 14.5, 0x20000000, 0x8000000e].map(gid => ({ ...map, layers: [{ ...layer, data: [14, gid] }] })),
  ]) expect(invalid(JSON.stringify(bad)).length).toBeGreaterThan(0);
});

it("B3 checks the version, width, height and tile size independently", () => {
  const grid = accepted(mapText);
  const meta: MapMeta = { version: grid.version, width: 100, height: 75, tileSize: 16, spawn: grid.spawn, attribution: "© OSM" };
  expect(mismatchWith(grid, meta)).toBeNull();
  const mismatch = mismatchWith(grid, { ...meta, version: "other" });
  expect(mismatch).toContain(grid.version);
  expect(mismatch).toContain("other");
  for (const field of ["width", "height", "tileSize"] as const) {
    expect(mismatchWith(grid, { ...meta, [field]: meta[field] + 1 })).toBeTruthy();
  }
});
