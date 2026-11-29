// 右上角常驻小地图：显示整张地图与"你"的位置；点击打开大地图（README §11.1）。
import { useLayoutEffect, useRef } from "react";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import { terrainPixels } from "@/shared/map/terrainPixels";
import type { MapMeta, Tile } from "@/infrastructure/contract";
import { minimapHeightPx, minimapWidthPx, tileToFraction } from "../functions/mapProjection";

type Props = { map: MapMeta | null; grid: TerrainGrid | null; you: Tile | null; onOpen: () => void };

export function TerrainPreview({ grid, testId }: { grid: TerrainGrid; testId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const image = context.createImageData(grid.width, grid.height);
    image.data.set(terrainPixels(grid));
    context.putImageData(image, 0, 0);
  }, [grid]);

  return (
    <canvas
      ref={canvas}
      data-testid={testId}
      aria-hidden="true"
      className="terrain-preview pointer-events-none absolute inset-0 h-full w-full"
      width={grid.width}
      height={grid.height}
    />
  );
}

export function MinimapCorner({ map, grid, you, onOpen }: Props) {
  const widthPx = minimapWidthPx;
  const heightPx = minimapHeightPx(map);
  const marker = map !== null && you !== null ? tileToFraction(you, map) : null;
  return (
    <section data-testid="minimap" className="pixel-panel absolute right-3 top-3 p-1.5">
      <button
        type="button"
        onClick={onOpen}
        title="点击或按空格打开大地图"
        className="map-surface relative block cursor-zoom-in border-2 border-ink"
        style={{ width: widthPx, height: heightPx }}
      >
        {grid !== null && <TerrainPreview grid={grid} testId="minimap-canvas" />}
        {marker !== null && (
          <span
            data-testid="minimap-you"
            className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 border-2 border-ink bg-human"
            style={{ left: `${marker.fx * 100}%`, top: `${marker.fy * 100}%` }}
          />
        )}
      </button>
      <div className="mt-1 flex justify-between text-[11px]">
        <span data-testid="minimap-coords">{you === null ? "—" : `(${you.x}, ${you.y})`}</span>
        <span className="opacity-70">空格 · 大地图</span>
      </div>
    </section>
  );
}
