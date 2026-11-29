import { useMemo } from "react";
import type { MapMeta } from "@/infrastructure/contract";
import { mapText } from "@/infrastructure/mapAsset";
import { mismatchWith, parseTerrainGrid, type TerrainGrid } from "@/shared/map/tiledMap";

const bundledMap = parseTerrainGrid(mapText);

export function useTerrainGrid(map: MapMeta | null): { grid: TerrainGrid | null; error: string | null } {
  return useMemo(() => {
    if (map === null) return { grid: null, error: null };
    if (bundledMap.kind === "invalid") return { grid: null, error: bundledMap.reason };
    const error = mismatchWith(bundledMap.grid, map);
    return { grid: error === null ? bundledMap.grid : null, error };
  }, [map]);
}
