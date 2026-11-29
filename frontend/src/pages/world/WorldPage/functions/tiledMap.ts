import type { MapMeta } from "@/infrastructure/contract";

export type Terrain = "Grass" | "Path" | "Road" | "Plaza" | "Building" | "Trees" | "Water";

export const walkableTerrain: Readonly<Record<Terrain, boolean>> = {
  Grass: true, Path: true, Road: true, Plaza: true, Building: false, Trees: false, Water: false,
};

export type TerrainGrid = {
  version: string;
  width: number;
  height: number;
  tileSize: number;
  spawn: { x: number; y: number };
  cells: readonly Terrain[];
};

export type TiledMapResult = { kind: "ok"; grid: TerrainGrid } | { kind: "invalid"; reason: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
}

function isTerrain(value: unknown): value is Terrain {
  return typeof value === "string" && Object.hasOwn(walkableTerrain, value);
}

function property(object: Record<string, unknown>, name: string, type: string): unknown {
  if (!Array.isArray(object.properties)) return undefined;
  const entries = object.properties.filter((p: unknown) => isObject(p) && p.name === name);
  const entry: unknown = entries[0];
  if (entries.length !== 1 || !isObject(entry) || ("type" in entry && entry.type !== type)) return undefined;
  return entry.value;
}

function readTileset(tilesets: unknown): { firstgid: number; byId: Map<number, Terrain> } | null {
  if (!Array.isArray(tilesets) || tilesets.length !== 1) return null;
  const set: unknown = tilesets[0];
  if (!isObject(set) || "source" in set || !isInt(set.firstgid) || set.firstgid <= 0 || !Array.isArray(set.tiles)) {
    return null;
  }

  const byId = new Map<number, Terrain>();
  for (const tile of set.tiles) {
    if (!isObject(tile) || !isInt(tile.id) || tile.id < 0 || byId.has(tile.id)) return null;
    const name = property(tile, "terrain", "string");
    if (!isTerrain(name) || property(tile, "walkable", "bool") !== walkableTerrain[name]) return null;
    byId.set(tile.id, name);
  }
  return { firstgid: set.firstgid, byId };
}

export function parseTerrainGrid(text: string): TiledMapResult {
  const formatError = { kind: "invalid", reason: "地图格式：需要合法的 JSON、orthogonal 朝向与 infinite=false" } as const;
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return formatError;
  }
  if (!isObject(root) || root.orientation !== "orthogonal" || root.infinite !== false) return formatError;

  const tileSize = root.tilewidth;
  if (!isInt(tileSize) || tileSize <= 0 || root.tileheight !== tileSize) {
    return { kind: "invalid", reason: "瓦片尺寸：tilewidth 与 tileheight 必须为相等的正整数" };
  }
  const { width, height } = root;
  const layers = Array.isArray(root.layers)
    ? root.layers.filter((layer: unknown) => isObject(layer) && layer.type === "tilelayer" && layer.name === "terrain")
    : [];
  const layer: unknown = layers[0];
  if (!isInt(width) || !isInt(height) || width <= 0 || height <= 0 || layers.length !== 1 || !isObject(layer) ||
      layer.width !== width || layer.height !== height || !Array.isArray(layer.data) || layer.data.length !== width * height) {
    return { kind: "invalid", reason: "地形图层：需要唯一的 terrain 瓦片图层，正宽高与地图一致，data 长度等于宽乘高" };
  }

  const set = readTileset(root.tilesets);
  if (!set) {
    return { kind: "invalid", reason: "内嵌图块集：需要一个内嵌 tileset、有效的 firstgid、唯一 tile id 及一致的 terrain 与 walkable 属性" };
  }
  const cells: Terrain[] = [];
  for (const gid of layer.data) {
    const terrain = isInt(gid) && gid > 0 && gid < 0x20000000 ? set.byId.get(gid - set.firstgid) : undefined;
    if (terrain === undefined) {
      return { kind: "invalid", reason: "地形 gid：必须为未翻转的正整数，且能在图块集中找到对应的 tile id" };
    }
    cells.push(terrain);
  }

  const version = property(root, "version", "string");
  const attribution = property(root, "attribution", "string");
  const x = property(root, "spawnX", "int");
  const y = property(root, "spawnY", "int");
  if (typeof version !== "string" || !version.trim() || typeof attribution !== "string" || !attribution.trim() ||
      !isInt(x) || !isInt(y)) {
    return { kind: "invalid", reason: "地图属性：需要非空 version、attribution 字符串及整数 spawnX、spawnY" };
  }
  const grid = { version, width, height, tileSize, spawn: { x, y }, cells };
  const spawnTerrain = terrainAt(grid, grid.spawn);
  if (spawnTerrain === null || !walkableTerrain[spawnTerrain]) {
    return { kind: "invalid", reason: "出生点必须在地图内并可行走" };
  }
  return { kind: "ok", grid };
}

export function terrainAt(grid: TerrainGrid, tile: { x: number; y: number }): Terrain | null {
  const { x, y } = tile;
  if (!isInt(x) || !isInt(y) || x < 0 || y < 0 || x >= grid.width || y >= grid.height) return null;
  return grid.cells[y * grid.width + x] ?? null;
}

export function mismatchWith(grid: TerrainGrid, meta: MapMeta): string | null {
  if (grid.version === meta.version && grid.width === meta.width && grid.height === meta.height && grid.tileSize === meta.tileSize) {
    return null;
  }
  const describe = (m: Pick<MapMeta, "version" | "width" | "height" | "tileSize">) =>
    `${m.version}（${m.width}×${m.height}，每格 ${m.tileSize} 像素）`;
  return `地图不一致：本地 ${describe(grid)}，服务器 ${describe(meta)}。`;
}
